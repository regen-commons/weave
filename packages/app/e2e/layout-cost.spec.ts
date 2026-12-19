// How long the browser takes to lay a page out. Layout grids that leave their one column to `auto` measure
// their content again at every level they are nested, so a page can look right and still freeze a phone: one
// layout of Your Initiative took Chromium over three seconds at 360 px, and sometimes crashed the tab.
import { expect, test } from "@playwright/test";
import { describeByTyping } from "./flow.ts";

/** Far above a healthy layout (a few milliseconds) and far below the fault (seconds), so a busy machine passes. */
const LIMIT_MS = 500;

test("Your Initiative lays out quickly with a checked card", async ({ page }) => {
  test.setTimeout(120_000);
  await describeByTyping(page);
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view], [aria-busy='true']"));
  await expect(page.locator(".rc-step-aside .rc-panel")).toBeVisible();
  const ms = await page.evaluate(() => {
    document.body.style.inlineSize = `${document.body.clientWidth - 1}px`;
    const start = performance.now();
    document.body.getBoundingClientRect();
    return performance.now() - start;
  });
  expect(ms, `one layout of the whole page took ${Math.round(ms)} ms`).toBeLessThan(LIMIT_MS);
});
