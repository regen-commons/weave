// The first view is the page itself, not a wait for the app. The server that runs these checks has its project
// index off, so Initiatives is its starter list, which the server knows before it answers.
import { expect, test } from "@playwright/test";
import { listProjects } from "./flow.ts";

const LIST = "/initiatives";
const APP_SCRIPT = /\/assets\/index-[\w-]+\.js$/u;

test("Initiatives shows its cards before the app's script arrives", async ({ page }) => {
  // Held, not refused: the page is what a slow connection shows while the script is on its way.
  await page.route(APP_SCRIPT, () => {});
  await page.goto(LIST, { waitUntil: "commit" });
  await expect(page.locator("#root[data-first-view] .rc-card-summary").first()).toBeVisible();
  await expect(page.locator("#root .rc-skeleton")).toHaveCount(0);
});

test("the app takes over Initiatives with the same cards, and never a skeleton between", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/public-projects") asked.push(request.url()); });
  await page.addInitScript(() => {
    const seen = { skeleton: false, takeover: 0, largest: 0 };
    Object.assign(window, { seen });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) seen.largest = entry.startTime; })
      .observe({ type: "largest-contentful-paint", buffered: true });
    let drawn = false;
    new MutationObserver(() => {
      const root = document.getElementById("root");
      if (root?.hasAttribute("data-first-view")) drawn = true;
      else if (root && drawn && !seen.takeover) seen.takeover = performance.now();
      if (root?.querySelector(".rc-card-grid .rc-skeleton, [aria-busy='true']")) seen.skeleton = true;
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  const served = await (await page.request.get(LIST)).text();
  await page.goto(LIST);
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));
  // Save works once the device's draft has opened, so the app, not the served page, is what answers here.
  await expect(page.getByRole("button", { name: /^Save: /u }).first()).toBeEnabled();
  const cards = await page.locator(".rc-card-summary").allTextContents();
  expect(cards.length).toBeGreaterThan(0);
  expect(served.match(/<p class="rc-card-summary">/gu)).toHaveLength(cards.length);
  const seen = await page.evaluate(() => (window as unknown as { seen: { skeleton: boolean; takeover: number; largest: number } }).seen);
  expect(seen.skeleton, "a skeleton replaced the cards").toBe(false);
  expect(seen.largest, "the largest paint is the served page's").toBeLessThan(seen.takeover);
  expect(asked, "the served page carries the list's answer").toEqual([]);
});

test("with projects in the index, the app takes over the same project cards", async ({ page }) => {
  const at = "2026-12-01T00:00:00.000Z";
  const uri = "at://did:plc:fixtureinitiativeaaaaaaa/org.hypercerts.collection/3m6bq4seedlib";
  await listProjects(page, {
    index: { status: "bounded", checkedAt: at, total: 1 }, next: null,
    projects: [{
      uri, name: "Community seed library", sharedAt: at, checkedAt: at, passages: ["Neighbours lend and swap local seed."],
      sourceUrl: `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?uri=${encodeURIComponent(uri)}`,
    }],
  });
  await page.goto(LIST);
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));
  await expect(page.getByRole("link", { name: "Community seed library" })).toBeVisible();
  await expect(page.getByText("1 project shared on Certified.")).toBeVisible();
  await expect(page.locator(".rc-card")).toHaveCount(1);
});
