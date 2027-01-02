import assert from "node:assert/strict";
import { test } from "node:test";
import {
  drawnFor,
  firstViewPainted,
  replacesFirstView,
  retireFirstView,
  type FirstViewWindow,
} from "../src/first-view.ts";

function root(firstView?: string) {
  const attributes = new Map<string, string>(firstView === undefined ? [] : [["data-first-view", firstView], ["inert", ""]]);
  let cleared = false;
  return {
    get dataset() {
      return { firstView: attributes.get("data-first-view") };
    },
    removeAttribute: (name: string) => void attributes.delete(name),
    replaceChildren: () => void (cleared = true),
    get state() {
      return { cleared, attributes: [...attributes.keys()] };
    },
  };
}

test("a view drawn for this address stays for the app to replace, and is no longer inert", () => {
  for (const [drawn, at] of [["/", "/"], ["/funding", "/funding"], ["/funding", "/funding/"]] as const) {
    const page = root(drawn);
    retireFirstView(page, at);
    assert.deepEqual(page.state, { cleared: false, attributes: [] }, `${drawn} at ${at}`);
  }
});

test("Home's view sent for another address is cleared before the app draws, so it never shows there", () => {
  for (const at of ["/settings", "/funding/some-fund", "/workspaces/abc", "/no-such-page"]) {
    const page = root("/");
    retireFirstView(page, at);
    assert.deepEqual(page.state, { cleared: true, attributes: [] }, at);
  }
});

test("a page with no first view, as in development, is left alone", () => {
  const page = root();
  retireFirstView(page, "/funding");
  assert.deepEqual(page.state, { cleared: false, attributes: [] });
});

test("the app's draws over its own first view do not arrive again, until a move to another page", () => {
  retireFirstView(root("/funding"), "/funding/");
  assert.equal(replacesFirstView("/funding"), true);
  assert.equal(replacesFirstView("/funding"), true, "drawn again at the same address");
  assert.equal(replacesFirstView("/settings"), false, "a move");
  assert.equal(replacesFirstView("/funding"), false, "back at the first page later, it arrives");
  // Home's view cleared from another address leaves that address's first draw to arrive.
  retireFirstView(root("/"), "/settings");
  assert.equal(replacesFirstView("/settings"), false);
});

function fakeWindow(options: {
  visibilityState?: string;
  paintEntries?: readonly unknown[];
  hasPerformance?: boolean;
  supportedEntryTypes?: readonly string[];
  hasObserver?: boolean;
  observeThrows?: boolean;
  emitOnObserve?: readonly unknown[];
} = {}) {
  const frames: (() => void)[] = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  const clearedTimers: number[] = [];
  const observed: { type: string; buffered: boolean }[] = [];
  let nextTimerId = 1;
  let observerCount = 0;
  let disconnected = 0;
  let callback: ((list: { getEntries(): readonly unknown[] }) => void) | undefined;

  class FakePerformanceObserver {
    static supportedEntryTypes = options.supportedEntryTypes;
    constructor(cb: (list: { getEntries(): readonly unknown[] }) => void) {
      observerCount++;
      callback = cb;
    }
    observe(init: { type: string; buffered: boolean }): void {
      observed.push(init);
      if (options.observeThrows) throw new TypeError("unsupported");
      if (options.emitOnObserve) callback?.({ getEntries: () => options.emitOnObserve! });
    }
    disconnect(): void {
      disconnected++;
    }
  }

  const win: FirstViewWindow = {
    document: { visibilityState: options.visibilityState ?? "visible" },
    ...(options.hasPerformance === false ? {} : {
      performance: {
        getEntriesByType: (type: string) => (type === "paint" ? (options.paintEntries ?? []) : []),
      },
    }),
    ...(options.hasObserver === false ? {} : { PerformanceObserver: FakePerformanceObserver }),
    requestAnimationFrame: (run: () => void) => {
      frames.push(run);
      return frames.length;
    },
    setTimeout: (run: () => void, ms: number) => {
      const id = nextTimerId++;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimeout: (id: number) => {
      clearedTimers.push(id);
      timers.delete(id);
    },
  };

  return {
    win,
    frames,
    timers,
    clearedTimers,
    observed,
    get observerCount() { return observerCount; },
    get disconnected() { return disconnected; },
    emit(entries: readonly unknown[] = [{}]) {
      callback?.({ getEntries: () => entries });
    },
    flushFrame() {
      const run = frames.shift();
      assert.ok(run, "expected a queued animation frame");
      run();
    },
    fireTimer(id = 1) {
      const entry = timers.get(id);
      assert.ok(entry, `expected timer ${id}`);
      timers.delete(id);
      entry.run();
    },
  };
}

function track(promise: Promise<void>) {
  let done = false;
  void promise.then(() => { done = true; });
  return {
    async settled() {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return done;
    },
  };
}

test("drawnFor matches the root's first-view address, ignoring trailing slashes", () => {
  assert.equal(drawnFor(root("/"), "/"), true);
  assert.equal(drawnFor(root("/funding"), "/funding"), true);
  assert.equal(drawnFor(root("/funding"), "/funding/"), true);
  assert.equal(drawnFor(root("/funding/"), "/funding"), true);
  assert.equal(drawnFor(root("/funding"), "/funding///"), true);
  assert.equal(drawnFor(root("/"), "/settings"), false);
  assert.equal(drawnFor(root("/"), "/?projectConsent"), false);
  assert.equal(drawnFor(root(), "/funding"), false);
});

test("firstViewPainted resolves at once on a hidden page without observing or waiting for frames", async () => {
  const page = fakeWindow({
    visibilityState: "hidden",
    supportedEntryTypes: ["largest-contentful-paint"],
    paintEntries: [],
  });
  const state = track(firstViewPainted(page.win, true));
  assert.equal(await state.settled(), true);
  assert.equal(page.observerCount, 0);
  assert.equal(page.timers.size, 0);
  assert.equal(page.frames.length, 0);

  const unrecorded = track(firstViewPainted(page.win, false));
  assert.equal(await unrecorded.settled(), true);
  assert.equal(page.frames.length, 0);
});

test("firstViewPainted observes buffered largest-contentful-paint entries and settles on the first entry", async () => {
  const page = fakeWindow({
    supportedEntryTypes: ["paint", "largest-contentful-paint"],
    paintEntries: [{}],
  });
  const wait = firstViewPainted(page.win, true, 500);
  const state = track(wait);
  assert.deepEqual(page.observed, [{ type: "largest-contentful-paint", buffered: true }]);
  assert.equal(page.timers.get(1)?.ms, 500);
  assert.equal(await state.settled(), false);

  // An empty entry batch does not settle early.
  page.emit([]);
  assert.equal(await state.settled(), false);

  page.emit([{ name: "" }]);
  await wait;
  assert.equal(await state.settled(), true);
  assert.equal(page.disconnected, 1);
  assert.deepEqual(page.clearedTimers, [1]);
  assert.equal(page.timers.size, 0);
  assert.equal(page.frames.length, 0);

  // A buffered entry delivered synchronously during observe settles without scheduling a timer.
  const syncPage = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    emitOnObserve: [{}],
  });
  await firstViewPainted(syncPage.win, true);
  assert.equal(syncPage.disconnected, 1);
  assert.equal(syncPage.timers.size, 0);
});

test("firstViewPainted settles and disconnects when the time limit fires before an entry arrives", async () => {
  const page = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    paintEntries: [],
  });
  const wait = firstViewPainted(page.win, true, 250);
  const state = track(wait);
  assert.equal(page.timers.get(1)?.ms, 250);
  assert.equal(await state.settled(), false);

  page.fireTimer(1);
  await wait;
  assert.equal(await state.settled(), true);
  assert.equal(page.disconnected, 1);
  assert.equal(page.frames.length, 0);

  // Default limit is 500 ms.
  const defaultLimit = fakeWindow({ supportedEntryTypes: ["largest-contentful-paint"] });
  const defaultWait = firstViewPainted(defaultLimit.win, true);
  assert.equal(defaultLimit.timers.get(1)?.ms, 500);
  defaultLimit.fireTimer(1);
  await defaultWait;
});

test("firstViewPainted falls back to the two-frame wait when observe throws", async () => {
  const unpainted = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    observeThrows: true,
    paintEntries: [],
  });
  const wait = firstViewPainted(unpainted.win, true);
  const state = track(wait);
  assert.equal(unpainted.disconnected, 1);
  assert.equal(unpainted.timers.size, 0);
  assert.equal(unpainted.frames.length, 1);
  assert.equal(await state.settled(), false);

  unpainted.flushFrame();
  assert.equal(unpainted.frames.length, 1);
  assert.equal(await state.settled(), false);

  unpainted.flushFrame();
  await wait;
  assert.equal(await state.settled(), true);

  const painted = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    observeThrows: true,
    paintEntries: [{}],
  });
  const paintedState = track(firstViewPainted(painted.win, true));
  assert.equal(await paintedState.settled(), true);
  assert.equal(painted.disconnected, 1);
  assert.equal(painted.timers.size, 0);
  assert.equal(painted.frames.length, 0);
});

test("firstViewPainted keeps the two-frame wait when largest-contentful-paint is unsupported", async () => {
  const noObserver = fakeWindow({ hasObserver: false, paintEntries: [] });
  const wait = firstViewPainted(noObserver.win, true);
  const state = track(wait);
  assert.equal(noObserver.timers.size, 0);
  assert.equal(noObserver.frames.length, 1);
  assert.equal(await state.settled(), false);
  noObserver.flushFrame();
  assert.equal(noObserver.frames.length, 1);
  assert.equal(await state.settled(), false);
  noObserver.flushFrame();
  await wait;
  assert.equal(await state.settled(), true);

  const noLcp = fakeWindow({ supportedEntryTypes: ["paint"], paintEntries: [] });
  const noLcpWait = firstViewPainted(noLcp.win, true);
  const noLcpState = track(noLcpWait);
  assert.equal(noLcp.observerCount, 0);
  assert.equal(noLcp.frames.length, 1);
  assert.equal(await noLcpState.settled(), false);
  noLcp.flushFrame();
  noLcp.flushFrame();
  await noLcpWait;
  assert.equal(await noLcpState.settled(), true);

  const painted = fakeWindow({ supportedEntryTypes: ["paint"], paintEntries: [{}] });
  const paintedState = track(firstViewPainted(painted.win, true));
  assert.equal(await paintedState.settled(), true);
  assert.equal(painted.observerCount, 0);
  assert.equal(painted.timers.size, 0);
  assert.equal(painted.frames.length, 0);
});

test("firstViewPainted skips largest-contentful-paint observation when recorded is false", async () => {
  const unpainted = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    paintEntries: [],
  });
  const wait = firstViewPainted(unpainted.win, false);
  const state = track(wait);
  assert.equal(unpainted.observerCount, 0);
  assert.equal(unpainted.timers.size, 0);
  assert.equal(unpainted.frames.length, 1);
  assert.equal(await state.settled(), false);
  unpainted.flushFrame();
  assert.equal(unpainted.frames.length, 1);
  assert.equal(await state.settled(), false);
  unpainted.flushFrame();
  await wait;
  assert.equal(await state.settled(), true);

  const painted = fakeWindow({
    supportedEntryTypes: ["largest-contentful-paint"],
    paintEntries: [{}],
  });
  const paintedState = track(firstViewPainted(painted.win, false));
  assert.equal(await paintedState.settled(), true);
  assert.equal(painted.observerCount, 0);
  assert.equal(painted.timers.size, 0);
  assert.equal(painted.frames.length, 0);
});
