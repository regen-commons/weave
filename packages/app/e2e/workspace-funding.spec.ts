import { expect, test, type Page } from "@playwright/test";
import { emptyFundingForm } from "../src/funding/contracts.ts";
import { compareWith, comparedWith, describeByTyping, expectAccessible } from "./flow.ts";

// Public project descriptions, with fixture accounts, membership and workspace documents.
const greenGoods = {
  id: "00000000-0000-4000-8000-000000000011",
  name: "Green Goods",
  description: "Green Goods supports community-led regenerative projects in land restoration, waste, education and clean energy. Communities can plan work, document evidence, review contributions and connect their activity with support.",
  isGlobal: true,
};
const techAndSun = {
  id: "00000000-0000-4000-8000-000000000022",
  name: "Tech & Sun: Solar Hubs for Builders and Communities in Nigeria",
  description: "Tech & Sun builds solar-powered hubs that transform how students and builders in Nigeria access electricity, internet, and opportunity. Our pilot hub in Awka is already live, and students and builders use it daily. Now we're scaling to Enugu and beyond.",
  isGlobal: false,
};

test.use({ serviceWorkers: "block" });

test("a direct funding link paints the program facts before JavaScript and keeps them while the catalog loads", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const script = Promise.withResolvers<void>();
  const catalog = Promise.withResolvers<void>();
  await page.route(/\/assets\/index-[^/]+\.js$/u, async route => {
    await script.promise;
    await route.continue();
  });
  // The catalog request is made by a worker, so intercept it on the context.
  await page.context().route(/\/assets\/funders-[^/]+\.json$/u, async route => {
    await catalog.promise;
    await route.continue();
  });
  const facts = page.locator(".rc-record-facts");
  const award = page.locator(".rc-record-overview");
  const position = () => facts.evaluate(element => Math.round(element.getBoundingClientRect().top));
  try {
    await page.goto("/funding/local-nlnet", { waitUntil: "commit" });
    await expect(page.locator("#root[data-first-view]")).toBeAttached();
    await expect(facts).toBeVisible();
    await expect(award).toBeVisible();
    await expect(page.getByRole("main")).toHaveCSS("animation-name", "none");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const top = await position();
    const words = await facts.locator("p").allTextContents();
    const terms = await award.locator("p").allTextContents();
    expect(words[0]?.trim()).toBeTruthy();
    expect(terms.length).toBeGreaterThan(1);
    script.resolve();
    await expect(page.locator("[data-loading=record]")).toBeAttached();
    await expect(facts.locator("p")).toHaveText(words);
    await expect(award.locator("p")).toHaveText(terms);
    expect(await position()).toBe(top);
    catalog.resolve();
    await expect(page.locator("[data-loading=record]")).toHaveCount(0);
    await expect(facts.locator("p")).toHaveText(words);
    await expect(award.locator("p")).toHaveText(terms);
    expect(await position()).toBe(top);
  } finally {
    script.resolve();
    catalog.resolve();
  }
});

async function fixtureAccount(page: Page, project: typeof greenGoods) {
  const repoDid = "did:plc:fundingworkspacefixture";
  const uri = `at://${repoDid}/org.hypercerts.collection/funding-qa`;
  const publicProject = { uri, repoDid, groupDid: repoDid, cid: "test", title: project.name, description: project.description };
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    available: true, signIn: "certified", user: { id: "00000000-0000-4000-8000-000000000033" },
  } }));
  await page.route("**/api/projects", (route) => {
    const command = route.request().postDataJSON();
    switch (command.action) {
      case "list_project_groups":
        return route.fulfill({ json: { groups: [{ groupDid: repoDid, role: "member" }] } });
      case "list_workspaces":
        return route.fulfill({ json: { workspaces: [
          { workspaceId: project.id, projectUri: uri, kind: "group", accessRole: "viewer", project: publicProject },
        ] } });
      case "list_projects":
        return route.fulfill({ json: { projects: [] } });
      case "team_load":
        if (command.workspaceId !== project.id)
          return route.fulfill({ status: 403, json: { error: "workspace_access_required" } });
        return route.fulfill({ json: { accessRole: "viewer", saved: {
          id: project.id, revision: 1, updatedAt: "2026-11-24T00:00:00Z",
          document: {
            version: 1,
            initiative: {
              name: project.name, description: project.description, locations: [], isGlobal: project.isGlobal,
              links: [], stage: null, lenses: [], themes: [], beneficiaries: [], languages: [],
            },
            needs: [], offers: [], funding: { form: emptyFundingForm(), programAnswers: {} },
          },
        } } });
      default:
        return route.fulfill({ status: 400, json: { error: "invalid_request" } });
    }
  });
}

/** Read the stored drafts, backups and active draft pointer without changing any of them. */
async function deviceState(page: Page): Promise<unknown> {
  return page.evaluate(async () => {
    const request = <T>(value: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      value.onsuccess = () => resolve(value.result);
      value.onerror = () => reject(value.error);
    });
    const database = await request(indexedDB.open("weave-drafts"));
    try {
      const tx = database.transaction(["drafts", "backups", "meta"]);
      return await Promise.all([
        request(tx.objectStore("drafts").getAll()),
        request(tx.objectStore("backups").getAll()),
        request(tx.objectStore("meta").get("last")),
      ]);
    } finally {
      database.close();
    }
  });
}

for (const project of [greenGoods, techAndSun]) {
  for (const withDraft of [false, true]) {
    test(`${project.name} keeps the same funding order and details ${withDraft ? "with another draft" : "without a draft"}`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: withDraft ? "dark" : "light" });
      await fixtureAccount(page, project);
      if (withDraft) await describeByTyping(page);
      await page.goto("/your-initiatives");
      const certified = page.getByRole("region", { name: "Certified Projects" });
      await expect(certified.getByRole("button", { name: project.name })).toBeVisible();
      if (withDraft) await expect(page.getByRole("button", { name: "River Keepers" })).toBeVisible();
      const before = await deviceState(page);

      await certified.getByRole("button", { name: project.name }).click();
      const preview = page.getByRole("region", { name: "Funding That Fits" });
      const previewLinks = preview.locator("h3 a");
      await expect(previewLinks).toHaveCount(2);
      const expected = await previewLinks.allTextContents();
      const firstFit = await preview.locator(".rc-fit").first().innerText();
      // It offers more of these fits where more than the two shown fit, and the whole catalog otherwise.
      const browse = preview.getByRole("link", { name: /^(See More Funds That Fit|Browse All Funding)$/u });
      await expect(browse).toHaveAttribute("href", `/funding?workspace=${project.id}`);
      await expect(previewLinks.first()).toHaveAttribute("href", new RegExp(`workspace=${project.id}`, "u"));
      await browse.focus();
      await page.keyboard.press("Enter");

      const main = page.getByRole("main");
      await expect(main.getByText(`Showing what fits ${project.name}.`)).toBeVisible();
      const fundLinks = main.locator("h2.rc-card-title a");
      await expect(fundLinks.first()).toHaveText(expected[0]!);
      await expect(fundLinks.nth(1)).toHaveText(expected[1]!);
      await expect(main.getByRole("button", { name: "Edit Details" })).toHaveCount(0);
      const selector = main.getByRole("button", { name: "Change Initiative" });
      await selector.focus();
      await page.keyboard.press("Enter");
      await expect(main.getByRole("radio", { name: project.name })).toBeChecked();
      await expect(main.getByRole("radio", { name: "River Keepers" })).toHaveCount(withDraft ? 1 : 0);
      await page.keyboard.press("Escape");
      if (process.env.WEAVE_FUNDING_PROOF) {
        await page.screenshot({ path: info.outputPath("funding.png") });
        if (info.project.name === "phone") {
          await page.setViewportSize({ width: 375, height: 780 });
          await page.screenshot({ path: info.outputPath("funding-375.png") });
        }
      }

      await fundLinks.first().click();
      const details = page.getByRole("dialog");
      await expect(comparedWith(details)).toContainText(project.name);
      await expect(details.locator(".rc-fit")).toHaveText(firstFit);
      await expect(details.locator("select[id^=condition-]")).toHaveCount(0);
      await compareWith(details, "No initiative");
      await expect(details.locator(".rc-fit")).toHaveCount(0);
      await page.goBack();
      await expect(main.getByText(`Showing what fits ${project.name}.`)).toBeVisible();
      await expect(fundLinks.first()).toHaveText(expected[0]!);
      expect(await deviceState(page)).toEqual(before);

      await selector.click();
      await main.getByRole("radio", { name: "No initiative" }).check();
      await expect(main.getByText("No initiative chosen, so fit is not shown or sorted on.")).toBeVisible();
      await expect(page).toHaveURL(/initiative=none$/u);
      const projectChoice = main.getByRole("radio", { name: project.name });
      await projectChoice.click();
      await expect(projectChoice).toBeChecked();
      await expect(fundLinks.first()).toHaveText(expected[0]!);
      expect(await deviceState(page)).toEqual(before);

      const detailHref = await fundLinks.first().getAttribute("href");
      expect(detailHref).toContain(`workspace=${project.id}`);
      await page.goto(detailHref!);
      await expect(comparedWith(main)).toContainText(project.name);
      await expect(main.locator(".rc-fit")).toHaveText(firstFit);
      await expect(main.locator("select[id^=condition-]")).toHaveCount(0);
      expect(await deviceState(page)).toEqual(before);
    });
  }
}

test("a refused workspace comparison leaves the existing draft intact", async ({ page }) => {
  await fixtureAccount(page, greenGoods);
  await describeByTyping(page);
  const before = await deviceState(page);
  await page.goto(`/funding?workspace=${techAndSun.id}`);
  await expect(page.getByText("Weave could not open this workspace for comparison.")).toBeVisible();
  await expect(page.getByText("Showing what fits River Keepers.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Details" })).toHaveCount(0);
  expect(await deviceState(page)).toEqual(before);
});

test("a public card compares current listings without opening or saving a different initiative", async ({ page }, info) => {
  const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
  const key = "3n2t7jfkyl72j";
  const uri = `at://${did}/org.hypercerts.collection/${key}`;
  const path = `/initiatives/${did.slice(8)}-${key}`;
  const checkedAt = "2026-11-21T00:00:00.000Z";
  const project = {
    uri, name: "Valley Nursery", sharedAt: checkedAt, checkedAt, sourceUrl: "https://api.hypercerts.dev/record",
    publisher: "Valley Growers", place: "Nairobi",
  };
  const listing = (id: string, title: string, capital: string) => ({
    uri: `at://${did}/com.regencommons.weave.supportListing/3n2t7jfkyl72${id}`, title, cid: "b" + "a".repeat(40),
    description: null, capitalForms: [capital], createdAt: checkedAt, expiresAt: null, updatedAt: null,
  });
  let withdrawn = false;
  await fixtureAccount(page, greenGoods);
  await page.route("**/api/public-projects**", route => route.fulfill({ json: {
    index: { status: "bounded", checkedAt, total: 1 }, next: null,
    projects: [{ ...project, passages: ["We restore stream banks."] }],
  } }));
  await page.route("**/api/public-initiative?**", route => route.fulfill({ json: {
    project: { ...project, description: [withdrawn ? "We run a nursery of native tree seedlings." : "We restore stream banks."], publisherLinks: [], organizationTypes: [], focus: [] },
    checkedAt, needs: withdrawn ? [] : [listing("a", "Composting workshop", "experiential")],
    offers: withdrawn ? [] : [listing("b", "200 native seedlings", "living")],
  } }));
  await describeByTyping(page);
  const before = await deviceState(page);
  await page.goto(path);
  const main = page.getByRole("main");
  await expect(comparedWith(main)).toHaveText("Compared with River Keepers");
  // Beside the page each exchange shows both sides. A phone, with no side panel, leaves them to the cards, which
  // say what fits and open how, at every width (DL-162).
  const wide = info.project.name === "wide";
  const pairs = main.locator(".rc-step-aside .rc-align-card").filter({ visible: true });
  await expect(pairs).toHaveCount(wide ? 2 : 0);
  if (wide) {
    await expect(pairs.filter({ hasText: "They offer" })).toContainText("200 native seedlings");
    await expect(pairs.filter({ hasText: "They offer" })).toContainText("You need");
  }
  const offers = main.getByRole("region", { name: /^What They Can Offer/u });
  await expect(offers.getByText("You need this")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `an initiative compared with yours, ${colorScheme}`);
  }
  const openers = [offers.getByRole("button", { name: "200 native seedlings" }), ...(wide ? [pairs.filter({ hasText: "They offer" }).getByRole("button")] : [])];
  const details = page.getByRole("dialog", { name: "What They Can Offer" });
  for (const opener of openers) {
    await opener.click();
    await expect(details.getByRole("heading", { name: "How You Align" })).toBeVisible();
    await expect(details.locator(".rc-align-mine")).toContainText("Native seedlings");
    await expectAccessible(page, "an offer's details");
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
  await compareWith(main, "Green Goods (team)");
  await expect(main.getByText(/no open needs or offers to compare/u)).toBeVisible();
  await expect(pairs).toHaveCount(0);
  await expect(main.getByText("200 native seedlings")).toBeVisible();
  expect(await deviceState(page)).toEqual(before);

  // Over the list, the sheet says it in one line and on the cards (DL-162).
  await page.goto("/initiatives");
  await page.getByRole("link", { name: project.name }).click();
  const sheet = page.getByRole("dialog", { name: project.name });
  await expect(comparedWith(sheet)).toHaveText("Compared with River Keepers");
  await expect(sheet.getByText("You need this")).toBeVisible();
  await expect(sheet.locator(".rc-align-card").filter({ visible: true })).toHaveCount(0);
  await expect(sheet.getByRole("heading", { name: "How You Align" })).toHaveCount(0);
  expect((await sheet.locator(".rc-comparison").boundingBox())!.height, "one line, or two short ones on a phone").toBeLessThan(wide ? 60 : 80);
  await expectAccessible(page, "an initiative's sheet, compared");
  await sheet.getByRole("link", { name: "View Full Details" }).click();
  await expect(pairs).toHaveCount(wide ? 2 : 0);
  await expect(comparedWith(main)).toHaveText("Compared with River Keepers");

  withdrawn = true;
  await page.reload();
  await expect(comparedWith(main)).toHaveText("Compared with River Keepers");
  await expect(main.getByText("200 native seedlings")).toHaveCount(0);
  // A fit on the project's own words has no card to open, so a phone shows it as well, and claims no offer.
  await expect(pairs).toHaveCount(1);
  await expect(pairs).toContainText("We run a nursery of native tree seedlings");
  await expect(pairs).not.toContainText("They offer");
  await expect(main.getByText("Nothing listed yet.")).toHaveCount(0);
  await expect(main.getByText("Describe Your Initiative")).toHaveCount(0);
});
