import {
  CLIENT_ERROR, MAX_USAGE_FRAMES, usageErrorType, usageFunctionName, usageScriptFile,
  type UsageFrame, type UsageRoute, type VisitEvent,
} from "@weave/api/usage-contract";
import { matchRoute } from "./routes.ts";

type SearchArea = "funding" | "initiative";
type SearchOutcome = "results" | "empty" | "unavailable";
export type UsageAttempt = { id: string; expiresAt: number; lastEventAt: number };

const attemptLifetime = 30 * 60_000;
const signInAttemptKey = "weave.usage.sign-in";

function usageEnabled(): boolean {
  return typeof window !== "undefined" && typeof import.meta.env !== "undefined" &&
    import.meta.env.MODE !== "prototype" && import.meta.env.VITE_WEAVE_USAGE_ENABLED === "true" &&
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl !== true;
}

export function reportUsage(attempt: UsageAttempt | undefined, event: string): void {
  if (!usageEnabled() || !attempt || Date.now() >= attempt.expiresAt) return;
  // A request may arrive out of order, especially when leaving the page to sign in.
  attempt.lastEventAt = Math.max(Date.now(), attempt.lastEventAt + 1);
  send([event, attempt.id, attempt.lastEventAt]);
}

export function beginUsage(event: string): UsageAttempt | undefined {
  if (!usageEnabled() || typeof globalThis.crypto?.randomUUID !== "function") return;
  const attempt = { id: crypto.randomUUID(), expiresAt: Date.now() + attemptLifetime, lastEventAt: 0 };
  reportUsage(attempt, event);
  return attempt;
}

/** Remember only the random ID and its expiry so the same tab can report the return from Certified. */
export function rememberSignInUsage(attempt: UsageAttempt | undefined): void {
  if (!attempt) return;
  try { window.sessionStorage.setItem(signInAttemptKey, JSON.stringify(attempt)); }
  catch { /* Sign-in works when tab storage is unavailable. */ }
}

export function takeSignInUsage(expectedId?: string): UsageAttempt | undefined {
  try {
    const stored = window.sessionStorage.getItem(signInAttemptKey);
    if (!stored) return;
    const value = JSON.parse(stored) as Partial<UsageAttempt> | null;
    if (expectedId && value?.id !== expectedId) return;
    window.sessionStorage.removeItem(signInAttemptKey);
    if (!usageEnabled()) return;
    if (value && typeof value.id === "string" && /^[0-9a-f-]{36}$/u.test(value.id) &&
        typeof value.expiresAt === "number" && typeof value.lastEventAt === "number")
      return { id: value.id, expiresAt: value.expiresAt, lastEventAt: value.lastEventAt };
  } catch { /* Missing or invalid storage leaves the return unmeasured. */ }
}

export function beginSearchUsage(area: SearchArea) {
  const attempt = beginUsage(`${area}-search-started`);
  return (outcome: SearchOutcome) => reportUsage(attempt, `${area}-search-${outcome}`);
}

const visitKey = "weave.usage.visit";
let memoryVisit: UsageAttempt | undefined;

function tabStorage(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

/**
 * This tab's visit: one random ID kept until 30 minutes pass with nothing reported, so a page's views
 * and actions can be followed through one visit and never joined to another. Only the ID and its
 * times are kept, in the tab's own storage.
 */
export function visitUsage(now = Date.now(), storage: Storage | null = tabStorage()): UsageAttempt | undefined {
  if (!usageEnabled() || typeof globalThis.crypto?.randomUUID !== "function") return;
  let stored: string | null = null;
  try { stored = storage?.getItem(visitKey) ?? null; } catch { /* A visit that cannot be read starts again. */ }
  const visit = renewVisit(stored ?? (memoryVisit ? JSON.stringify(memoryVisit) : null), now, () => crypto.randomUUID());
  memoryVisit = visit;
  try { storage?.setItem(visitKey, JSON.stringify(visit)); } catch { /* The visit lasts for this page. */ }
  return visit;
}

/** The visit a report belongs to: the stored one while it is live, otherwise a new one. Either way it now lasts 30 more minutes. */
export function renewVisit(stored: string | null, now: number, newId: () => string): UsageAttempt {
  let visit: UsageAttempt | undefined;
  try {
    const value = JSON.parse(stored ?? "null") as Partial<UsageAttempt> | null;
    if (value && typeof value.id === "string" && /^[0-9a-f-]{36}$/u.test(value.id) &&
        typeof value.expiresAt === "number" && typeof value.lastEventAt === "number" && now < value.expiresAt)
      visit = { id: value.id, expiresAt: value.expiresAt, lastEventAt: value.lastEventAt };
  } catch { /* Unreadable: a new visit. */ }
  return { ...(visit ?? { id: newId(), lastEventAt: 0 }), expiresAt: now + attemptLifetime };
}

/** The page name for a path, as the usage contract knows it, or `not-found`. */
export function usageRoute(pathname = window.location.pathname): UsageRoute {
  // Every RouteName must be a usage route: this assignment fails to compile when one is missing.
  const name: UsageRoute | undefined = matchRoute(pathname)?.name;
  return name ?? "not-found";
}

function send(body: unknown[]): void {
  void fetch("/api/usage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    signal: AbortSignal.timeout(4000),
  }).catch(() => {});
}

function stamp(visit: UsageAttempt): number {
  visit.lastEventAt = Math.max(Date.now(), visit.lastEventAt + 1);
  try { tabStorage()?.setItem(visitKey, JSON.stringify(visit)); } catch { /* Kept in memory. */ }
  return visit.lastEventAt;
}

/** Reports a page view or an action on the page, by the page's name only. */
export function reportVisit(event: VisitEvent, route: UsageRoute = usageRoute()): void {
  const visit = visitUsage();
  if (visit) send([event, visit.id, stamp(visit), route]);
}

const frameLine = /^\s*(?:at\s+(?:(.+?)\s+\()?|(.*?)@)(.+?):(\d+):(\d+)\)?\s*$/u;

/**
 * Weave's own frames from an error's stack, failing frame first: the script's file name, line, column
 * and minified function name. Frames from other sites, extensions or inline code are left out.
 */
export function usageFrames(stack: unknown, origin: string): UsageFrame[] {
  if (typeof stack !== "string") return [];
  const frames: UsageFrame[] = [];
  for (const line of stack.split("\n")) {
    const match = frameLine.exec(line);
    if (!match) continue;
    const [, chromeName, otherName, url, row, column] = match;
    const prefix = `${origin}/assets/`;
    if (!url?.startsWith(prefix)) continue;
    const file = url.slice(prefix.length);
    if (!usageScriptFile(file)) continue;
    const fn = usageFunctionName((chromeName ?? otherName ?? "").replace(/^(?:async|new)\s+/u, ""));
    frames.push([file, Number(row), Number(column), fn]);
    if (frames.length === MAX_USAGE_FRAMES) break;
  }
  return frames;
}

const errorLimit = 5;
const errorsSeen = new Set<string>();

/** Reports a browser error's type and Weave's own frames. Never its message, which can hold what a person typed. */
export function reportClientError(error: unknown, handled = false): void {
  if (errorsSeen.size >= errorLimit) return;
  const errorType = error instanceof Error ? usageErrorType(error.name) : "NonError";
  const frames = usageFrames(error instanceof Error ? error.stack : undefined, window.location.origin);
  const key = `${errorType} ${frames[0]?.join(":") ?? ""}`;
  if (errorsSeen.has(key)) return;
  const visit = visitUsage();
  if (!visit) return;
  errorsSeen.add(key);
  send([CLIENT_ERROR, visit.id, stamp(visit), usageRoute(), errorType, handled, frames]);
}

/** Reports errors no part of the app caught: thrown, or a promise rejected with nothing to handle it. */
export function reportBrowserErrors(target: Window): void {
  target.addEventListener("error", (event) => reportClientError(event.error));
  target.addEventListener("unhandledrejection", (event) => reportClientError(event.reason));
}
