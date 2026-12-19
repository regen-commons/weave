import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleBuildId, withBuildMeta } from "../dev/build-version.ts";
import {
  BUILD_META_NAME,
  FALLBACK_DELAY_MS,
  IDLE_TIMEOUT_MS,
  UPDATE_CHECK_COOLDOWN_MS,
  VERSION_URL,
  dismissAppUpdate,
  getAppUpdateState,
  hasAppUpdate,
  markAppUpdateAvailable,
  registerWorkerWhenIdle,
  resetAppUpdateState,
  shouldReloadOnNavigate,
  subscribeAppUpdate,
  type WorkerWindow,
} from "../src/register-worker.ts";

function page(options: {
  readyState?: string;
  idle?: boolean;
  worker?: boolean;
  controller?: unknown;
  onLine?: boolean;
  visibilityState?: string;
  pageBuild?: string | null;
  versionBuild?: string | null;
  versionOk?: boolean;
  startTime?: number;
} = {}) {
  const steps: string[] = [];
  const pending: (() => void)[] = [];
  const windowListeners = new Map<string, (() => void)[]>();
  const docListeners = new Map<string, (() => void)[]>();
  const workerListeners = new Map<string, (() => void)[]>();
  let clock = options.startTime ?? 100_000;
  let visibility = options.visibilityState ?? "visible";
  let onLine = options.onLine ?? true;
  let versionBuild = options.versionBuild;
  let updateCalls = 0;

  const registration = {
    update: async () => {
      updateCalls++;
      steps.push("update");
    },
  };

  const win: WorkerWindow = {
    document: {
      readyState: options.readyState ?? "interactive",
      get visibilityState() {
        return visibility;
      },
      querySelector: (selector) => {
        if (selector === `meta[name="${BUILD_META_NAME}"]` && options.pageBuild !== undefined) {
          return options.pageBuild === null ? null : { getAttribute: (name) => (name === "content" ? options.pageBuild! : null) };
        }
        return null;
      },
      addEventListener: (type, listener) => {
        const list = docListeners.get(type) ?? [];
        list.push(listener);
        docListeners.set(type, list);
      },
    },
    navigator: options.worker === false ? {} : {
      get onLine() {
        return onLine;
      },
      serviceWorker: {
        controller: options.controller,
        register: async (url, { scope }) => {
          steps.push(`register ${url} ${scope}`);
          return registration;
        },
        addEventListener: (type, listener) => {
          const list = workerListeners.get(type) ?? [];
          list.push(listener);
          workerListeners.set(type, list);
        },
      },
    },
    fetch: async (input) => {
      steps.push(`fetch ${input}`);
      if (options.versionOk === false) return { ok: false, json: async () => ({}) };
      return { ok: true, json: async () => (versionBuild ? { build: versionBuild } : {}) };
    },
    addEventListener: (type, listener) => {
      if (type === "load") {
        steps.push(`wait for ${type}`);
        pending.push(listener);
      } else {
        const list = windowListeners.get(type) ?? [];
        list.push(listener);
        windowListeners.set(type, list);
      }
    },
    setTimeout: (run, ms) => { steps.push(`after ${ms} ms`); pending.push(run); },
    ...(options.idle === false ? {} : {
      requestIdleCallback: (run: () => void, { timeout }: { timeout: number }) => { steps.push(`when idle, at most ${timeout} ms`); pending.push(run); },
    }),
    now: () => clock,
  };

  const next = () => pending.shift()?.();
  const advance = (ms: number) => { clock += ms; };
  const setVisibility = (state: string) => {
    visibility = state;
    for (const listener of docListeners.get("visibilitychange") ?? []) listener();
  };
  const setOnLine = (value: boolean) => {
    onLine = value;
    if (value) for (const listener of windowListeners.get("online") ?? []) listener();
  };
  const fireControllerChange = () => {
    for (const listener of workerListeners.get("controllerchange") ?? []) listener();
  };
  const setVersionBuild = (nextBuild: string | null) => { versionBuild = nextBuild; };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  return {
    win,
    steps,
    next,
    advance,
    setVisibility,
    setOnLine,
    fireControllerChange,
    setVersionBuild,
    flush,
    get updateCalls() {
      return updateCalls;
    },
  };
}

test("the worker registers once the page has loaded and the browser is idle, never during start-up", () => {
  const { win, steps, next } = page();
  registerWorkerWhenIdle(win, () => {});
  assert.deepEqual(steps, ["wait for load"]);
  next();
  assert.deepEqual(steps, ["wait for load", `when idle, at most ${IDLE_TIMEOUT_MS} ms`]);
  next();
  assert.deepEqual(steps.at(-1), "register /sw.js /");
});

test("a page already loaded waits only for idle, and a browser without idle callbacks waits a moment", () => {
  const loaded = page({ readyState: "complete" });
  registerWorkerWhenIdle(loaded.win, () => {});
  assert.deepEqual(loaded.steps, [`when idle, at most ${IDLE_TIMEOUT_MS} ms`]);
  const noIdle = page({ readyState: "complete", idle: false });
  registerWorkerWhenIdle(noIdle.win, () => {});
  assert.deepEqual(noIdle.steps, [`after ${FALLBACK_DELAY_MS} ms`]);
  noIdle.next();
  assert.equal(noIdle.steps.at(-1), "register /sw.js /");
});

test("a browser with no service workers registers nothing", () => {
  const { win, steps } = page({ worker: false });
  registerWorkerWhenIdle(win, () => {});
  assert.deepEqual(steps, []);
});

test("returning to a visible tab checks for updates after the cooldown, and reconnecting checks at once", async () => {
  const harness = page({ readyState: "complete", controller: {} });
  registerWorkerWhenIdle(harness.win, () => {});
  harness.next();
  await harness.flush();
  assert.equal(harness.updateCalls, 0);

  // Within cooldown: tab switches stay quiet.
  harness.setVisibility("hidden");
  harness.advance(UPDATE_CHECK_COOLDOWN_MS - 1);
  harness.setVisibility("visible");
  assert.equal(harness.updateCalls, 0);

  // Past cooldown: returning to the tab checks for a newer worker.
  harness.advance(1);
  harness.setVisibility("visible");
  assert.equal(harness.updateCalls, 1);

  // Hidden or offline skips checks.
  harness.advance(UPDATE_CHECK_COOLDOWN_MS + 10);
  harness.setVisibility("hidden");
  assert.equal(harness.updateCalls, 1);
  harness.setOnLine(false);
  harness.setVisibility("visible");
  assert.equal(harness.updateCalls, 1);

  // Coming back online checks immediately even within cooldown.
  harness.setOnLine(true);
  assert.equal(harness.updateCalls, 2);
});

test("a first-time install does not announce an update, while a later controller change does", async () => {
  let updates = 0;
  const harness = page({
    readyState: "complete",
    controller: undefined,
    pageBuild: "build-v1",
    versionBuild: "build-v1",
  });
  registerWorkerWhenIdle(harness.win, () => { updates++; });

  // First claim on a brand-new visit is silent.
  harness.fireControllerChange();
  await harness.flush();
  assert.equal(updates, 0);

  // A later deploy replaces that controller with a different build while the tab stays open.
  harness.setVersionBuild("build-v2");
  harness.fireControllerChange();
  await harness.flush();
  assert.equal(updates, 1);
});

test("a fresh network-first load whose new worker matches the page build does not show a false update notice", async () => {
  let updates = 0;
  const harness = page({
    readyState: "complete",
    controller: {},
    pageBuild: "build-v2",
    versionBuild: "build-v2",
  });
  registerWorkerWhenIdle(harness.win, () => { updates++; });

  harness.fireControllerChange();
  await harness.flush();
  assert.equal(updates, 0);
  assert.ok(harness.steps.includes(`fetch ${VERSION_URL}`));
});

test("a tab left open on an earlier build announces an update when a newer worker takes control", async () => {
  let updates = 0;
  const harness = page({
    readyState: "complete",
    controller: {},
    pageBuild: "build-v1",
    versionBuild: "build-v2",
  });
  registerWorkerWhenIdle(harness.win, () => { updates++; });

  harness.fireControllerChange();
  await harness.flush();
  assert.equal(updates, 1);
});

test("dismissing the update notice hides it while keeping the pending update active for the next navigation", () => {
  resetAppUpdateState();
  let notifications = 0;
  const unsubscribe = subscribeAppUpdate(() => { notifications++; });
  try {
    assert.deepEqual(getAppUpdateState(), { available: false, dismissed: false });
    assert.equal(hasAppUpdate(), false);

    markAppUpdateAvailable();
    assert.deepEqual(getAppUpdateState(), { available: true, dismissed: false });
    assert.equal(hasAppUpdate(), true);
    assert.equal(notifications, 1);

    dismissAppUpdate();
    assert.deepEqual(getAppUpdateState(), { available: true, dismissed: true });
    assert.equal(hasAppUpdate(), true);
    assert.equal(notifications, 2);
  } finally {
    unsubscribe();
    resetAppUpdateState();
  }
});

test("next-navigation upgrades run between regular pages, never on form steps, sheets, filters or pre-leave callbacks", () => {
  const ready = { updateAvailable: true, hasBefore: false, prototype: false };
  assert.equal(shouldReloadOnNavigate("/", "/funding", ready), true);
  assert.equal(shouldReloadOnNavigate("/funding", "/initiatives", ready), true);
  assert.equal(shouldReloadOnNavigate("/settings", "/your-initiatives", ready), true);
  assert.equal(shouldReloadOnNavigate("/", "/start/new", ready), true);

  // No update, prototype build, or pre-leave callback stays client-side.
  assert.equal(shouldReloadOnNavigate("/", "/funding", { ...ready, updateAvailable: false }), false);
  assert.equal(shouldReloadOnNavigate("/", "/funding", { ...ready, prototype: true }), false);
  assert.equal(shouldReloadOnNavigate("/", "/funding", { ...ready, hasBefore: true }), false);

  // Same-page filter/query changes stay client-side.
  assert.equal(shouldReloadOnNavigate("/funding", "/funding?q=watershed", ready), false);

  // Form steps never lose in-progress input.
  assert.equal(shouldReloadOnNavigate("/start/initiative", "/start/needs", ready), false);
  assert.equal(shouldReloadOnNavigate("/start/needs", "/funding", ready), false);
  assert.equal(shouldReloadOnNavigate("/start/offers", "/your-initiative", ready), false);

  // Opening or leaving a detail sheet stays smooth over its list.
  assert.equal(shouldReloadOnNavigate("/funding", "/funding/local-nlnet", ready), false);
  assert.equal(shouldReloadOnNavigate("/funding/local-nlnet", "/funding", ready), false);
  assert.equal(shouldReloadOnNavigate("/initiatives", "/initiatives/garden-commons", ready), false);
});

test("build-version hashes chunks and catalog assets deterministically and stamps HTML heads", () => {
  const a = bundleBuildId([
    { fileName: "assets/index-1.js", content: "console.log(1)" },
    { fileName: "assets/funders-1.json", content: '{"funders":[]}' },
    { fileName: "index.html", content: "<html>old</html>" },
  ]);
  const b = bundleBuildId([
    { fileName: "assets/funders-1.json", content: '{"funders":[]}' },
    { fileName: "assets/index-1.js", content: "console.log(1)" },
    { fileName: "index.html", content: "<html>ignored</html>" },
  ]);
  const c = bundleBuildId([
    { fileName: "assets/index-1.js", content: "console.log(1)" },
    { fileName: "assets/funders-2.json", content: '{"funders":[{"id":"new"}]}' },
  ]);
  assert.equal(a, b, "order and HTML changes do not alter the asset build stamp");
  assert.notEqual(a, c, "catalog or chunk changes produce a new build stamp");
  assert.match(a, /^[0-9a-f]{12}$/u);

  const stamped = withBuildMeta("<html><head><title>Weave</title></head><body></body></html>", a);
  assert.ok(stamped.includes(`<meta name="${BUILD_META_NAME}" content="${a}">`));
  const replaced = withBuildMeta(stamped, c);
  assert.ok(replaced.includes(`<meta name="${BUILD_META_NAME}" content="${c}">`));
  assert.ok(!replaced.includes(`content="${a}"`));
});

test("the build uses network-first navigations with a precached shell fallback and registers the worker lazily", () => {
  const config = readFileSync(fileURLToPath(new URL("../vite.config.ts", import.meta.url)), "utf8");
  assert.match(config, /injectRegister: false,/u);
  assert.match(config, /navigateFallback: null,/u);
  assert.match(config, /handler: "NetworkFirst"/u);
  assert.match(config, /precacheFallback: \{ fallbackURL: "\/shell\.html" \}/u);
  const main = readFileSync(fileURLToPath(new URL("../src/main.tsx", import.meta.url)), "utf8");
  assert.match(main, /registerWorkerWhenIdle\(window\)/u);
});

test("the built service worker precaches shell.html and version.json without precaching page HTML", (context) => {
  const swPath = fileURLToPath(new URL("../dist/sw.js", import.meta.url));
  if (!existsSync(swPath)) {
    context.skip("Build @weave/app first; CI builds before running this check.");
    return;
  }
  const sw = readFileSync(swPath, "utf8");
  assert.match(sw, /url:"shell\.html"/u);
  assert.match(sw, /url:"version\.json"/u);
  assert.doesNotMatch(sw, /url:"index\.html"/u);
  assert.doesNotMatch(sw, /url:"funding\/index\.html"/u);
  assert.doesNotMatch(sw, /NavigationRoute\([^)]*createHandlerBoundToURL\("\/index\.html"\)/u);

  const version = JSON.parse(readFileSync(fileURLToPath(new URL("../dist/version.json", import.meta.url)), "utf8")) as { build: string };
  assert.match(version.build, /^[0-9a-f]{12}$/u);
  for (const file of ["../dist/index.html", "../dist/shell.html", "../dist/funding/index.html"]) {
    const html = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
    assert.ok(html.includes(`<meta name="${BUILD_META_NAME}" content="${version.build}">`), `${file} carries matching build stamp`);
  }
});
