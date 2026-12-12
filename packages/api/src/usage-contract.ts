/**
 * What Weave's pages may report to `/api/usage`, shared by the page that sends a report and the server
 * that checks it. Every value is a fixed name, a random ID, a time, a page's route name or a minified
 * stack frame from Weave's own scripts. Nothing a person typed, no address, record ID or error message
 * has a place in it.
 *
 * On the wire a report is a JSON array:
 * - `[event, attempt, timestamp]` for a sign-in or search step;
 * - `[event, visit, timestamp, route]` for a page view or an action on a page;
 * - `["client-error", visit, timestamp, route, errorType, handled, frames]` for a browser error, where
 *   each frame is `[file, line, column, functionName]`.
 */

/** Steps of one sign-in or search attempt. Each attempt has its own random ID. */
export const ATTEMPT_EVENTS = [
  "sign-in-started", "sign-in-handoff", "sign-in-start-failed", "sign-in-completed",
  "sign-in-cancelled", "sign-in-expired", "sign-in-failed",
  "funding-search-started", "funding-search-results", "funding-search-empty", "funding-search-unavailable",
  "initiative-search-started", "initiative-search-results", "initiative-search-empty", "initiative-search-unavailable",
] as const;

/** What happens during one visit: a tab's run of activity until 30 minutes pass without any. */
export const VISIT_EVENTS = [
  "page-viewed", "team-save-completed", "team-save-failed", "listings-published", "listings-failed",
  "shortlist-added",
] as const;

export const CLIENT_ERROR = "client-error";

/**
 * The app's page names (`RouteName` in the app), and `not-found` for an address the app has no page
 * for. The app's tests keep the two lists the same.
 */
export const USAGE_ROUTES = [
  "home", "new-initiative", "initiative", "needs", "offers", "your-initiative", "your-initiatives",
  "partners", "funding", "initiatives", "initiative-detail", "opportunity", "settings", "shortlist",
  "team-workspace", "update-confirm", "update-unsubscribe", "update-accurate", "not-found",
] as const;

export type AttemptEvent = (typeof ATTEMPT_EVENTS)[number];
export type VisitEvent = (typeof VISIT_EVENTS)[number];
export type UsageRoute = (typeof USAGE_ROUTES)[number];
/** A minified stack frame from one of Weave's own scripts: file name, line, column and function name. */
export type UsageFrame = readonly [file: string, line: number, column: number, fn: string];

export type UsageReport =
  | { kind: "attempt"; event: AttemptEvent; attempt: string; timestamp: number }
  | { kind: "visit"; event: VisitEvent; attempt: string; timestamp: number; route: UsageRoute }
  | {
    kind: "client-error"; attempt: string; timestamp: number; route: UsageRoute;
    errorType: string; handled: boolean; frames: readonly UsageFrame[];
  };

/** The largest report body the server reads, in bytes. A full error report stays well under it. */
export const MAX_USAGE_BYTES = 1024;
export const MAX_USAGE_FRAMES = 10;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** A built script's own file name, such as `index-B3x9.js`. Paths, queries and other sites' files are not. */
const scriptFile = /^[A-Za-z0-9_-]{1,80}\.js$/u;
/** A minified function name. Anything longer or stranger is dropped to an empty name. */
const functionName = /^[A-Za-z_$][\w$.<>]{0,59}$/u;
/** A built-in error type such as `TypeError`, or a class name. Never the message. */
const errorTypeName = /^[A-Za-z_$][\w$]{0,39}$/u;
const maxClockSkew = 5 * 60_000;

const attemptEvents: ReadonlySet<string> = new Set(ATTEMPT_EVENTS);
const visitEvents: ReadonlySet<string> = new Set(VISIT_EVENTS);
const routes: ReadonlySet<string> = new Set(USAGE_ROUTES);

export const isUsageRoute = (value: unknown): value is UsageRoute => typeof value === "string" && routes.has(value);
export const usageScriptFile = (value: string): boolean => scriptFile.test(value);
export const usageFunctionName = (value: string): string => (functionName.test(value) ? value : "");
export const usageErrorType = (value: unknown): string =>
  typeof value === "string" && errorTypeName.test(value) ? value : "Error";

const lineNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function parseFrame(value: unknown): UsageFrame | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [file, line, column, fn]: unknown[] = value;
  if (typeof file !== "string" || !scriptFile.test(file) || !lineNumber(line) || !lineNumber(column) ||
      typeof fn !== "string" || (fn !== "" && !functionName.test(fn))) return null;
  return [file, line, column, fn];
}

/** Checks a report against the contract. Anything extra, unknown or malformed makes the whole report invalid. */
export function parseUsageReport(value: unknown, now = Date.now()): UsageReport | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const [event, attempt, sent, route, errorType, handled, frames]: unknown[] = value;
  if (typeof event !== "string" || typeof attempt !== "string" || !uuid.test(attempt) ||
      typeof sent !== "number" || !Number.isSafeInteger(sent)) return null;
  const timestamp = Math.abs(sent - now) <= maxClockSkew ? sent : now;
  if (attemptEvents.has(event))
    return value.length === 3 ? { kind: "attempt", event: event as AttemptEvent, attempt, timestamp } : null;
  if (!isUsageRoute(route)) return null;
  if (visitEvents.has(event))
    return value.length === 4 ? { kind: "visit", event: event as VisitEvent, attempt, timestamp, route } : null;
  if (event !== CLIENT_ERROR || value.length !== 7 || typeof errorType !== "string" || !errorTypeName.test(errorType) ||
      typeof handled !== "boolean" || !Array.isArray(frames) || frames.length > MAX_USAGE_FRAMES) return null;
  const parsed = frames.map(parseFrame);
  if (parsed.some((frame) => frame === null)) return null;
  return { kind: "client-error", attempt, timestamp, route, errorType, handled, frames: parsed as UsageFrame[] };
}
