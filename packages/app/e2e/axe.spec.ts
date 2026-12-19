// axe on every route, in light and dark, at 360 and 1280: a first visit, and the same routes with a checked
// card. WCAG 2.2 AA is the PRD's bar. A failure lists each rule, its impact and the elements it found.
import { test, type Page } from "@playwright/test";
import { describeByTyping, expectAccessible } from "./flow.ts";

/**
 * Every page a person can reach without an account, empty steps included. A record is the fund page every
 * catalog holds. An initiative's record needs the public project list, which the build has no copy of, so
 * workspace-funding.spec.ts scans one with stand-in records.
 */
const FIRST_VISIT = [
  "/", "/initiatives", "/funding", "/funding/local-nlnet", "/start/initiative", "/start/needs", "/start/offers",
  "/your-initiative", "/your-initiatives", "/partners", "/settings", "/no-such-page",
];
/** Every page again once a card is checked: most of them change, with the card's fit, partners and prompts. */
const WITH_A_CARD = [
  "/start/initiative", "/start/needs", "/start/offers", "/your-initiative", "/your-initiatives", "/funding",
  "/funding/local-nlnet", "/partners", "/settings", "/",
];

/**
 * Opens a page and waits until the app has drawn it: the prerendered first view is inert until the app takes
 * over, and a list or ranking still loading is marked busy. axe treats inert content as hidden.
 */
async function scan(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("main").waitFor();
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view], [aria-busy='true']"), undefined, { timeout: 20_000 });
  await expectAccessible(page, path);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });

    for (const path of FIRST_VISIT)
      test(`first visit ${path}`, async ({ page }) => {
        await scan(page, path);
      });

    test("with a checked card, every page", async ({ page }) => {
      test.setTimeout(180_000);
      await describeByTyping(page);
      for (const path of WITH_A_CARD) await test.step(path, () => scan(page, path));
    });
  });
}
