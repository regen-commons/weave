// Proves a public initiative's page holds together for someone with an initiative of their own (DL-160, DL-161):
// the Compare with menu sits in the side panel, a long name in it never pushes the actions out of reach, and a
// photo the project uses twice shows once. Synthetic records only.
import { expect, test } from "@playwright/test";
import { box, continueButton, field, RIVER_KEEPERS } from "./flow.ts";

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
  const menu = page.getByRole("combobox", { name: "Compare with" });
  await expect(menu).toBeVisible();
  await expect(menu.locator("option", { hasText: LONG_NAME })).toHaveCount(1);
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
});
