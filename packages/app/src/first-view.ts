// The page's first view, drawn at build time (dev/prerender.ts), is replaced by the app's own drawing.
// This readies the root for it: a view drawn for another address goes at once, as it does when the
// server sent Home's file for an address with no file of its own, and the marks that kept the view
// inert, and hidden away from Home, come off.

/** The part of the app's root element this reads and changes. */
export interface FirstViewRoot {
  readonly dataset: { firstView?: string };
  removeAttribute(name: string): void;
  replaceChildren(): void;
}

/** The parts of the window `firstViewPainted` reads. */
export interface FirstViewWindow {
  readonly document: { readonly visibilityState?: string };
  readonly performance?: {
    getEntriesByType(type: string): readonly unknown[];
  };
  readonly PerformanceObserver?: {
    readonly supportedEntryTypes?: readonly string[];
    new (callback: (list: { getEntries(): readonly unknown[] }) => void): {
      observe(options: { type: string; buffered: boolean }): void;
      disconnect(): void;
    };
  };
  requestAnimationFrame(run: () => void): unknown;
  setTimeout(run: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/u, "") : path);

/** Whether the root carries a first view drawn for this address. */
export function drawnFor(root: Pick<FirstViewRoot, "dataset">, pathname: string): boolean {
  const drawn = root.dataset.firstView;
  return drawn !== undefined && trimmed(drawn) === trimmed(pathname);
}

function twoFrameWait(win: FirstViewWindow): Promise<void> {
  if (!win.performance || win.performance.getEntriesByType("paint").length > 0) return Promise.resolve();
  return new Promise<void>((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
}

/**
 * Waits for the browser to paint a prerendered first view before the app replaces the root. On a
 * hidden page it resolves at once. When the browser is expected to record a largest paint for this
 * view and supports observing `largest-contentful-paint`, it waits for the first buffered entry up
 * to `limitMs`; otherwise it keeps the two-frame wait when no paint entry exists yet.
 */
export function firstViewPainted(win: FirstViewWindow, recorded: boolean, limitMs = 500): Promise<void> {
  if (win.document.visibilityState === "hidden") return Promise.resolve();
  const Observer = win.PerformanceObserver;
  if (recorded && Observer?.supportedEntryTypes?.includes("largest-contentful-paint")) {
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: number | undefined;
      let observer: { disconnect(): void } | undefined;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) {
          win.clearTimeout(timer);
          timer = undefined;
        }
        observer?.disconnect();
        resolve();
      };
      try {
        const instance = new Observer((list) => {
          if (list.getEntries().length > 0) finish();
        });
        observer = instance;
        instance.observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        observer?.disconnect();
        if (!settled) {
          settled = true;
          void twoFrameWait(win).then(resolve);
        }
        return;
      }
      if (!settled) {
        timer = win.setTimeout(() => {
          timer = undefined;
          finish();
        }, limitMs);
      }
    });
  }
  return twoFrameWait(win);
}

/** The address whose first view the app's first draw replaces, until that page is on screen. */
let kept: string | undefined;

export function retireFirstView(root: FirstViewRoot, pathname: string): void {
  if (root.dataset.firstView === undefined) return;
  if (drawnFor(root, pathname)) kept = trimmed(pathname);
  else root.replaceChildren();
  root.removeAttribute("data-first-view");
  root.removeAttribute("inert");
}

/**
 * Whether the page at this address replaces its own first view, which has already arrived on
 * screen, so the app's draw of it does not arrive a second time (ui/Page.tsx). It stays so however
 * often that page is drawn, until a page at another address is: after a move, a page arrives again.
 */
export function replacesFirstView(pathname: string): boolean {
  if (kept === trimmed(pathname)) return true;
  kept = undefined;
  return false;
}
