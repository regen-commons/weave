// The service worker that keeps Weave working offline (vite-plugin-pwa writes it as /sw.js). Its
// registration waits until the page has loaded and the browser is idle, so it never competes with
// the first draw or the first taps. Once registered, returning to a backgrounded tab or coming
// back online checks for a newer worker; when one replaces an earlier controller for a different
// build, the app surfaces a refresh notice and upgrades on the next non-form page navigation.
import { matchRoute, splitRoute } from "./routes.ts";

export interface WorkerRegistrationLike {
  update(): Promise<unknown>;
}

export interface WorkerContainerLike {
  readonly controller?: unknown;
  register(url: string, options: { scope: string }): Promise<unknown>;
  addEventListener?(type: "controllerchange", listener: () => void): void;
}

/** The parts of the window this reads. */
export interface WorkerWindow {
  readonly document: {
    readonly readyState: string;
    readonly visibilityState?: string;
    querySelector?(selector: string): { getAttribute(name: string): string | null } | null;
    addEventListener?(type: "visibilitychange", listener: () => void): void;
  };
  readonly navigator: {
    readonly onLine?: boolean;
    readonly serviceWorker?: WorkerContainerLike;
  };
  fetch?(input: string, init?: RequestInit): Promise<{ ok: boolean; json(): Promise<unknown> }>;
  addEventListener(type: "load" | "online", listener: () => void, options?: { once?: boolean }): void;
  setTimeout(run: () => void, ms: number): unknown;
  requestIdleCallback?: (run: () => void, options: { timeout: number }) => unknown;
  now?: () => number;
}

/** The longest the registration waits for an idle moment once the page has loaded. */
export const IDLE_TIMEOUT_MS = 10_000;
/** Where a browser with no idle callback registers instead, after the page has loaded. */
export const FALLBACK_DELAY_MS = 3_000;
/** Minimum gap between visibility-triggered worker update checks so tab switching stays quiet. */
export const UPDATE_CHECK_COOLDOWN_MS = 60_000;
/** Meta tag written into every built HTML page with its deterministic build stamp. */
export const BUILD_META_NAME = "weave-build";
/** Precached JSON emitted beside the app shell with the active worker's build stamp. */
export const VERSION_URL = "/version.json";

export interface AppUpdateState {
  readonly available: boolean;
  readonly dismissed: boolean;
}

let updateState: AppUpdateState = { available: false, dismissed: false };
const updateListeners = new Set<() => void>();

function setUpdateState(next: AppUpdateState): void {
  if (next.available === updateState.available && next.dismissed === updateState.dismissed) return;
  updateState = next;
  for (const listener of updateListeners) listener();
}

export function getAppUpdateState(): AppUpdateState {
  return updateState;
}

export function hasAppUpdate(): boolean {
  return updateState.available;
}

export function subscribeAppUpdate(listener: () => void): () => void {
  updateListeners.add(listener);
  return () => void updateListeners.delete(listener);
}

export function markAppUpdateAvailable(): void {
  setUpdateState({ available: true, dismissed: updateState.dismissed });
}

export function dismissAppUpdate(): void {
  if (!updateState.available || updateState.dismissed) return;
  setUpdateState({ available: true, dismissed: true });
}

/** Resets module-level update state. For unit tests only. */
export function resetAppUpdateState(): void {
  updateState = { available: false, dismissed: false };
}

/**
 * Whether moving from `here` to `to` should perform a full browser navigation so a waiting
 * release takes effect cleanly. Form steps, sheets, same-page filter updates and moves with a
 * pre-leave callback stay client-side so in-progress input and sheet state are never lost.
 */
export function shouldReloadOnNavigate(
  here: string,
  to: string,
  options: { updateAvailable: boolean; hasBefore: boolean; prototype: boolean },
): boolean {
  if (!options.updateAvailable || options.hasBefore || options.prototype) return false;
  const fromPath = splitRoute(here).pathname;
  const toPath = splitRoute(to).pathname;
  if (fromPath === toPath) return false;
  const current = matchRoute(fromPath);
  const target = matchRoute(toPath);
  if (current?.form || current?.sheet || target?.sheet) return false;
  return true;
}

function readPageBuild(doc: WorkerWindow["document"]): string | null {
  const value = doc.querySelector?.(`meta[name="${BUILD_META_NAME}"]`)?.getAttribute("content")?.trim();
  return value || null;
}

async function workerMatchesPageBuild(win: WorkerWindow): Promise<boolean> {
  const pageBuild = readPageBuild(win.document);
  if (!pageBuild || !win.fetch) return false;
  try {
    const response = await win.fetch(VERSION_URL, { cache: "no-store" });
    if (!response.ok) return false;
    const data: unknown = await response.json();
    return typeof data === "object" && data !== null && (data as { build?: unknown }).build === pageBuild;
  } catch {
    return false;
  }
}

export function registerWorkerWhenIdle(
  win: WorkerWindow,
  onUpdate: () => void = markAppUpdateAvailable,
): void {
  const worker = win.navigator.serviceWorker;
  if (!worker) return;
  let hadController = Boolean(worker.controller);
  let registration: WorkerRegistrationLike | null = null;
  let lastCheck = 0;
  const now = () => win.now?.() ?? Date.now();

  // Listen immediately so an early browser-triggered worker update is never missed while
  // registration waits for idle. Ignore the very first claim when no worker controlled the page.
  worker.addEventListener?.("controllerchange", () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    void workerMatchesPageBuild(win).then((matches) => {
      if (!matches) onUpdate();
    });
  });

  const checkForUpdate = (force: boolean) => {
    if (!registration || win.navigator.onLine === false) return;
    const current = now();
    if (!force && lastCheck > 0 && current - lastCheck < UPDATE_CHECK_COOLDOWN_MS) return;
    lastCheck = current;
    registration.update().catch(() => {});
  };

  win.document.addEventListener?.("visibilitychange", () => {
    if (win.document.visibilityState === "visible") checkForUpdate(false);
  });
  win.addEventListener("online", () => {
    checkForUpdate(true);
  });

  const register = () => {
    lastCheck = now();
    // A worker that cannot register leaves the app working online; nothing to tell the person.
    worker.register("/sw.js", { scope: "/" }).then((result) => {
      if (result && typeof result === "object" && "update" in result && typeof (result as WorkerRegistrationLike).update === "function") {
        registration = result as WorkerRegistrationLike;
      }
    }).catch(() => {});
  };
  const whenIdle = () => {
    if (win.requestIdleCallback) win.requestIdleCallback(register, { timeout: IDLE_TIMEOUT_MS });
    else win.setTimeout(register, FALLBACK_DELAY_MS);
  };
  if (win.document.readyState === "complete") whenIdle();
  else win.addEventListener("load", whenIdle, { once: true });
}
