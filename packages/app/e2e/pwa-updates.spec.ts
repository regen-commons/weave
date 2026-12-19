// Proves that returning visitors get fresh HTML on a single refresh (network-first navigation),
// offline navigation still boots from precached shell.html, and already-open tabs show the
// accessible update notice and upgrade seamlessly on Refresh or the next non-form navigation.
import http from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.use({ serviceWorkers: "allow" });

test("active service worker fetches fresh HTML on a single refresh and falls back to shell.html offline", async ({ context, page, baseURL }) => {
  // Proxy the production preview server over a real localhost HTTP origin so Chromium runs the
  // real Service Worker fetch lifecycle without CDP route interception bypassing the controller.
  let deployTag = "v1";
  let freshServed = 0;
  const upstream = new URL(baseURL ?? "http://localhost:4796");
  const server = http.createServer((req, res) => {
    const reqPath = req.url ?? "/";
    const proxied = http.request(
      {
        host: upstream.hostname,
        port: upstream.port,
        method: req.method,
        path: reqPath,
        headers: { ...req.headers, host: upstream.host, "accept-encoding": "identity" },
      },
      (upstreamRes) => {
        const headers = { ...upstreamRes.headers };
        if (reqPath === "/" && upstreamRes.statusCode === 200) {
          const chunks: Buffer[] = [];
          upstreamRes.on("data", (chunk: Buffer) => chunks.push(chunk));
          upstreamRes.on("end", () => {
            const html = Buffer.concat(chunks)
              .toString("utf8")
              .replace("</head>", `<meta name="weave-deploy-tag" content="${deployTag}"></head>`);
            if (deployTag === "v2") freshServed++;
            delete headers["content-length"];
            delete headers["content-encoding"];
            res.writeHead(200, headers);
            res.end(html);
          });
          return;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, headers);
        upstreamRes.pipe(res);
      },
    );
    proxied.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(proxied);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;

  try {
    await page.goto(`${origin}/`);
    await page.getByRole("main").waitFor();
    await expect(page.locator('meta[name="weave-deploy-tag"]')).toHaveAttribute("content", "v1");

    // Wait for the idle-registered service worker to install, precache, and claim the page.
    await page.waitForFunction(
      () => Boolean(navigator.serviceWorker?.controller),
      undefined,
      { timeout: 20_000 },
    );

    // Simulate a new deploy on the origin while the earlier service worker is still active.
    deployTag = "v2";
    await page.reload();
    await page.getByRole("main").waitFor();
    expect(freshServed).toBeGreaterThanOrEqual(1);
    await expect(page.locator('meta[name="weave-deploy-tag"]')).toHaveAttribute("content", "v2");

    const controllerUrl = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? "");
    expect(controllerUrl).toBe(`${origin}/sw.js`);

    // Going offline on an unvisited route still boots via precached shell.html and precached chunks.
    await context.setOffline(true);
    try {
      await page.goto(`${origin}/settings`);
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("update notice is accessible in both themes, dismissible, and upgrades on Refresh or next page navigation", async ({ page }, testInfo) => {
  // Use a controllable serviceWorker shim so we can fire controllerchange deterministically
  // without waiting for a real second deploy on disk.
  await page.addInitScript(() => {
    const listeners: Record<string, (() => void)[]> = {};
    const registration = {
      update: async () => {
        (window as unknown as { __updateChecks: number }).__updateChecks += 1;
      },
    };
    (window as unknown as { __updateChecks: number }).__updateChecks = 0;
    (window as unknown as { __triggerSwUpdate: () => void }).__triggerSwUpdate = () => {
      for (const listener of listeners.controllerchange ?? []) listener();
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: { state: "activated" },
        register: async () => registration,
        addEventListener: (type: string, listener: () => void) => {
          listeners[type] = [...(listeners[type] ?? []), listener];
        },
      },
    });
  });

  await page.route("**/version.json", async (route) => {
    await route.fulfill({ json: { build: "next-release-99" } });
  });

  await page.goto("/");
  await page.getByRole("main").waitFor();
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));

  // Trigger a background controller replacement for a newer build.
  await page.evaluate(() => (window as unknown as { __triggerSwUpdate: () => void }).__triggerSwUpdate());

  const notice = page.locator("section.rc-notice[data-tone='info']");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("A newer version of Weave is ready.");
  await expect(notice).toContainText("Refresh to load the latest pages and funding dates.");

  // Check WCAG 2.2 AA and optional rendered proof in both light and dark themes.
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations, `axe violations in ${theme} theme`).toEqual([]);
    if (process.env.WEAVE_UPDATE_PROOF_DIR) {
      await page.screenshot({
        path: `${process.env.WEAVE_UPDATE_PROOF_DIR}/update-notice-${testInfo.project.name}-${theme}.png`,
      });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Keyboard reachability: Not Now dismisses the notice, and the next top-level nav does a full reload.
  const notNow = notice.getByRole("button", { name: "Not Now", exact: true });
  await notNow.focus();
  await page.keyboard.press("Enter");
  await expect(notice).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as { __beforeNavMarker: boolean }).__beforeNavMarker = true;
  });
  await page.locator("nav").getByRole("link", { name: "Funding", exact: true }).first().click();
  await page.waitForURL("**/funding");
  await expect(page.getByRole("heading", { level: 1, name: "Funding" })).toBeVisible();
  const survivedClientNav = await page.evaluate(
    () => (window as unknown as { __beforeNavMarker?: boolean }).__beforeNavMarker === true,
  );
  expect(survivedClientNav).toBe(false);

  // On a form step, the notice reassures about the device draft and Refresh reloads cleanly.
  await page.goto("/start/initiative");
  await page.getByRole("main").waitFor();
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));
  await page.evaluate(() => {
    (window as unknown as { __formMarker: boolean }).__formMarker = true;
    (window as unknown as { __triggerSwUpdate: () => void }).__triggerSwUpdate();
  });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Your draft stays on this device.");

  const refresh = notice.getByRole("button", { name: "Refresh", exact: true });
  await refresh.focus();
  await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
  await page.getByRole("main").waitFor();
  const survivedReload = await page.evaluate(
    () => (window as unknown as { __formMarker?: boolean }).__formMarker === true,
  );
  expect(survivedReload).toBe(false);
});
