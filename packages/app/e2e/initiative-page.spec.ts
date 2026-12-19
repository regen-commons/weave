// Proves a public initiative's page holds together for someone with an initiative of their own (DL-160, DL-161):
// the menu that compares it sits in the side panel, a long name in it never pushes the actions out of reach, and a
// photo the project uses twice shows once. Then that its needs and offers are cards of one size, that a card opens
// its details, and that its sheet opens the page and Back returns to the sheet (DL-162). Synthetic records only.
import { expect, test } from "@playwright/test";
import { box, comparedWith, compareWith, continueButton, field, RIVER_KEEPERS } from "./flow.ts";

test.use({ serviceWorkers: "block" });

const did = "did:plc:fixtureinitiativeaaaaaaa";
const uri = `at://${did}/org.hypercerts.collection/3m6bq4seedlib`;
const address = "/initiatives/fixtureinitiativeaaaaaaa-3m6bq4seedlib";
const at = "2026-12-01T00:00:00.000Z";
const shared = {
  uri, name: "Community seed library", sharedAt: at, checkedAt: at, publisher: "Seed neighbours", place: "Upper valley",
  sourceUrl: `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?uri=${encodeURIComponent(uri)}`,
};
const LONG_NAME = "River Keepers Of The Upper And Lower Valley Riverbank Restoration And Youth Programme";
// One dark pixel: the page only needs a picture that loads.
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("the side panel keeps every action in reach beside a long initiative name, and a repeated photo shows once", async ({ page }) => {
  await page.route("**/api/public-projects**", (route) => route.fulfill({ json: {
    index: { status: "bounded", checkedAt: at, total: 1 }, next: null,
    projects: [{ ...shared, passages: ["Neighbours lend and swap local seed."] }],
  } }));
  await page.route("**/api/public-initiative**", (route) => new URL(route.request().url()).searchParams.has("image")
    ? route.fulfill({ body: PIXEL, contentType: "image/png" })
    : route.fulfill({ json: {
      project: {
        ...shared, description: ["Neighbours lend and swap local seed."], focus: [], organizationTypes: [],
        publisherLinks: [{ label: "www.seed-neighbours.example.org", url: "https://www.seed-neighbours.example.org/" }],
        banner: true, works: [
          { title: "Saturday seed swaps", image: "work/3m6bq4seedact", imageRepeats: true },
          { title: "School seed packs", image: "work/3m6bq4seedtwo" },
        ],
      },
      needs: [], offers: [], checkedAt: at,
    } }));

  // An initiative on this device, under a name longer than the panel.
  await page.goto("/start/new");
  await expect(page).toHaveURL(/\/start\/initiative$/u);
  await box(page).fill(RIVER_KEEPERS);
  await page.getByRole("button", { name: "Fill In The Fields" }).click();
  await expect(field(page, "Name")).toHaveValue("River Keepers");
  await field(page, "Name").fill(LONG_NAME);
  await continueButton(page).click();
  await expect(page).toHaveURL(/\/start\/needs$/u);

  await page.goto(address);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shared.name);
  const menu = page.getByRole("button", { name: "Change Initiative" });
  await expect(menu).toBeVisible();
  await expect(comparedWith(page.getByRole("main"))).toContainText(LONG_NAME);
  await menu.click();
  await expect(page.getByRole("radio", { name: LONG_NAME })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "School seed packs" })).toBeVisible();

  const panel = page.locator(".rc-step-aside");
  expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth), "the panel does not scroll sideways").toBeLessThanOrEqual(0);
  const room = (await panel.boundingBox())!;
  for (const control of [menu, page.getByRole("link", { name: /seed-neighbours/u }), page.getByRole("button", { name: "Add To Shortlist" }), page.getByRole("button", { name: "Share", exact: true })]) {
    const place = (await control.boundingBox())!;
    expect(place.x).toBeGreaterThanOrEqual(room.x - 1);
    expect(place.x + place.width).toBeLessThanOrEqual(room.x + room.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "the page does not scroll sideways").toBeLessThanOrEqual(0);

  const pictures = page.getByRole("main").locator(".rc-media img");
  await expect(pictures).toHaveCount(2);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    expect(await picture.evaluate((image) => Math.round(image.getBoundingClientRect().height - image.parentElement!.getBoundingClientRect().height)),
      "a picture is cropped to its frame").toBe(0);
  }

  // A pick made in the sheet holds on the page it opens, and on the way back.
  await page.goto("/initiatives");
  await page.getByRole("link", { name: shared.name }).click();
  const sheet = page.getByRole("dialog", { name: shared.name });
  await expect(comparedWith(sheet)).toContainText(LONG_NAME);
  await compareWith(sheet, "No initiative");
  await sheet.getByRole("link", { name: "View Full Details" }).click();
  await expect(panel.getByRole("button", { name: "Choose Initiative" })).toBeVisible();
  await page.goBack();
  await expect(sheet.getByRole("button", { name: "Choose Initiative" })).toBeVisible();
});

test("needs and offers are cards of one size that open their details, and the sheet opens the page", async ({ page }) => {
  const LONG = "Native mangrove and reed seedlings for two hectares of riverbank, grown from local seed and ready to plant out before the March rains begin";
  const listing = (key: string, title: string, description: string | null, capitalForms: string[]) => ({
    uri: `at://${did}/com.regencommons.weave.supportListing/3m6bq4listin${key}`, cid: `b${"a".repeat(58)}`, title, description,
    capitalForms, createdAt: at, updatedAt: null, expiresAt: null,
  });
  await page.route("**/api/public-projects**", (route) => route.fulfill({ json: {
    index: { status: "bounded", checkedAt: at, total: 1 }, next: null,
    projects: [{ ...shared, passages: ["Neighbours lend and swap local seed."] }],
  } }));
  await page.route("**/api/public-initiative**", (route) => route.fulfill({ json: {
    project: {
      ...shared, description: ["Neighbours lend and swap local seed."], focus: [], organizationTypes: [],
      publisherLinks: [{ label: "seed-neighbours.example.org", url: "https://seed-neighbours.example.org/" }],
    },
    needs: [
      listing("a", "A water pump", null, ["material"]),
      listing("b", LONG, `${LONG}, with someone to show us how.`, ["living", "material", "intellectual", "experiential", "social", "financial", "cultural", "spiritual"]),
    ],
    offers: [listing("c", "Seed packs for schools", null, ["living"])], checkedAt: at,
  } }));

  await page.goto("/initiatives");
  await page.getByRole("link", { name: shared.name }).click();
  const sheet = page.getByRole("dialog", { name: shared.name });
  await expect(sheet.getByRole("heading", { name: /^What They Need/u })).toBeVisible();
  const cards = sheet.locator(".rc-ask-card");
  await expect(cards).toHaveCount(3);
  const sizes = await cards.evaluateAll((all) => all.map((card) => ({ height: Math.round(card.getBoundingClientRect().height), spills: card.scrollWidth > card.clientWidth })));
  expect(new Set(sizes.map(({ height }) => height)).size, "every card is one height").toBe(1);
  expect(sizes.some(({ spills }) => spills), "nothing runs out of a card").toBe(false);

  const card = sheet.getByRole("button", { name: /^Native mangrove/u });
  await card.focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "What They Need" });
  await expect(details.getByText(`${LONG}, with someone to show us how.`)).toBeVisible();
  await expect(details.locator(".rc-kind-list > li"), "every kind is explained, those the card counted too").toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(card).toBeFocused();

  await sheet.getByRole("link", { name: "View Full Details" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shared.name);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${address}$`, "u"));
  await expect(page.locator(".rc-step-aside").getByRole("heading", { name: "How You Align" })).toBeVisible();
  await page.goBack();
  await expect(sheet).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shared.name);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shared.name);
});
