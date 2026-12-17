// Proves DL-158: Home preview cards carry no shortlist bookmark toggle (shortlisting stays on
// detail sheets/pages, full lists, and Your Initiative's Funding That Fits matches with feedback).
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { describeByTyping } from "./flow.ts";

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.use({ serviceWorkers: "block" });

test("Home omits card bookmark toggles while detail sheets and Funding list toggle with feedback", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("main").waitFor();
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));

  const soonCards = page.locator('section[aria-labelledby="soon"] .rc-card');
  await expect(soonCards.first()).toBeVisible({ timeout: 20_000 });
  // Neither Home preview strip renders card bookmark toggles.
  await expect(page.locator('button[aria-label^="Add to shortlist:"]')).toHaveCount(0);

  if (process.env.WEAVE_SHORTLIST_PROOF_DIR) {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await soonCards.first().scrollIntoViewIfNeeded();
      const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(violations, `Home axe violations in ${theme} theme`).toEqual([]);
      await page.screenshot({
        path: `${process.env.WEAVE_SHORTLIST_PROOF_DIR}/home-soon-${testInfo.project.name}-${theme}.png`,
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }

  // Opening a card from Home still offers the full Add To Shortlist action in its detail sheet.
  await soonCards.first().locator(".rc-card-title a").click();
  const addButton = page.getByRole("button", { name: "Add To Shortlist", exact: true });
  await expect(addButton).toBeVisible();
  await addButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "On Your Shortlist", exact: true })).toBeVisible();

  // Funding list keeps card bookmark toggles with shortlist count feedback (toggle the second card
  // so we add a new fund alongside the one shortlisted from Home's detail sheet).
  await page.goto("/funding");
  await page.getByRole("main").waitFor();
  await page.waitForFunction(() => !document.querySelector("#root[data-first-view]"));
  const listToggle = page.locator('.rc-card button[aria-label^="Add to shortlist:"]').nth(1);
  await expect(listToggle).toBeVisible({ timeout: 20_000 });
  await expect(listToggle).toHaveAttribute("aria-pressed", "false");
  await listToggle.focus();
  await page.keyboard.press("Enter");
  await expect(listToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: /shortlist/iu }).first()).toBeVisible();
});

test("Your Initiative Funding That Fits cards bookmark with inline shortlist feedback", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await describeByTyping(page);

  const section = page.locator('section[aria-labelledby="finish-funding"]');
  const toggle = section.locator('.rc-card button[aria-label^="Add to shortlist:"]').first();
  await expect(toggle).toBeVisible({ timeout: 40_000 });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(section.getByRole("link", { name: /your shortlist/iu })).toBeVisible();

  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await section.scrollIntoViewIfNeeded();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations, `Your Initiative axe violations in ${theme} theme`).toEqual([]);
    if (process.env.WEAVE_SHORTLIST_PROOF_DIR) {
      await page.screenshot({
        path: `${process.env.WEAVE_SHORTLIST_PROOF_DIR}/your-initiative-funding-${testInfo.project.name}-${theme}.png`,
      });
    }
  }
});
