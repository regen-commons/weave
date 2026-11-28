import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { emptyFundingForm } from "../src/funding/contracts.ts";

// D50: a project's weekly update, beside a team draft's public listings, and its email links. Fixture account,
// workspace and answers only: nothing is sent.
test.use({ serviceWorkers: "block" });

const workspaceId = "00000000-0000-4000-8000-000000000051";
const entryId = "00000000-0000-4000-8000-000000000052";
const repoDid = "did:plc:weeklyupdatefixtureaaaaa";
const uri = `at://${repoDid}/org.hypercerts.collection/weekly-update-qa`;
const token = "Qx".repeat(21) + "Q";

async function editorWorkspace(page: Page, commands: Record<string, unknown>[]) {
  const publicProject = { uri, repoDid, groupDid: repoDid, cid: "test", title: "Riverbank Seed Library",
    description: "A community seed library on the riverbank." };
  let pulse: Record<string, unknown> = { status: "none", email: null, frequency: null, expiresAt: null, hasListings: true };
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    available: true, signIn: "certified", user: { id: "00000000-0000-4000-8000-000000000053" },
  } }));
  await page.route("**/api/projects", (route) => {
    const command = route.request().postDataJSON();
    commands.push(command);
    switch (command.action) {
      case "list_project_groups": return route.fulfill({ json: { groups: [{ groupDid: repoDid, role: "member" }] } });
      case "list_workspaces": return route.fulfill({ json: { workspaces: [
        { workspaceId, projectUri: uri, kind: "group", accessRole: "editor", project: publicProject }] } });
      case "list_projects": return route.fulfill({ json: { projects: [] } });
      case "team_load": return route.fulfill({ json: { accessRole: "editor", saved: {
        id: workspaceId, revision: 2, updatedAt: "2026-11-24T00:00:00Z",
        document: {
          version: 1,
          initiative: { name: "Riverbank Seed Library", description: "A community seed library on the riverbank.", locations: [],
            isGlobal: false, links: [], stage: null, lenses: [], themes: [], beneficiaries: [], languages: [] },
          needs: [{ id: entryId, value: { title: "Volunteers to sort donated seed", description: "Two weekends a month",
            capitalForms: ["social"], amount: null, timeframe: null, urgency: null, placeScope: "here", exchangeTerms: ["open"],
            purpose: null, capacity: null, audience: null, status: "open" } }],
          offers: [], funding: { form: emptyFundingForm(), programAnswers: {} },
        },
      } } });
      case "support_state": return route.fulfill({ json: { workspaceId, nextCursor: null, listings: [
        { kind: "need", entryId, status: "published", record: { title: "Volunteers to sort donated seed" } }] } });
      case "pulse_state": return route.fulfill({ json: pulse });
      case "pulse_subscribe":
        pulse = { status: "pending", email: command.email, frequency: command.frequency, expiresAt: "2026-12-01T07:00:00Z", hasListings: true };
        return route.fulfill({ json: pulse });
      default: return route.fulfill({ status: 400, json: { error: "invalid_request" } });
    }
  });
}

// The phone project draws at 360 px and the wide one at 1280.
{
  for (const colorScheme of ["light", "dark"] as const) {
    test(`an editor asks for the weekly update and confirms by email, ${colorScheme}`, async ({ page }, testInfo) => {
      const width = testInfo.project.name;
      await page.emulateMedia({ colorScheme });
      const commands: Record<string, unknown>[] = [];
      await editorWorkspace(page, commands);
      await page.goto(`/workspaces/${workspaceId}`);
      const get = page.getByRole("button", { name: "Get Weekly Update" });
      await expect(get).toBeVisible();
      await expect(page.getByText("Get a weekly email about new partners for your public listings and funding that closes soon.")).toBeVisible();
      await get.click();
      const dialog = page.getByRole("dialog", { name: "Weekly Update" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Email address")).toBeFocused();
      // A wrong address is caught here, beside the field, and nothing is sent.
      await dialog.getByLabel("Email address").fill("pat@example");
      await dialog.getByRole("button", { name: "Send Confirmation" }).click();
      await expect(dialog.getByRole("alert")).toHaveText(/It needs a name, an @ and a domain/u);
      expect(commands.some((command) => command.action === "pulse_subscribe")).toBe(false);
      await dialog.getByLabel("Email address").fill("Pat@Example.org");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await dialog.getByRole("radio", { name: /Every two weeks/u }).check();
      expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`dialog-${width}-${colorScheme}.png`) });
      await dialog.getByRole("button", { name: "Send Confirmation" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(/^Waiting for you to confirm pat@example\.org\./u)).toBeVisible();
      await expect(page.getByRole("button", { name: "Change Weekly Update" })).toBeVisible();
      expect(commands.find((command) => command.action === "pulse_subscribe"))
        .toEqual({ action: "pulse_subscribe", workspaceId, email: "pat@example.org", frequency: "fortnightly" });
      await page.screenshot({ path: testInfo.outputPath(`row-${width}-${colorScheme}.png`) });
    });

    test(`a link from the email acts only when its button is pressed, and keeps its code out of the address, ${colorScheme}`, async ({ page }, testInfo) => {
      const width = testInfo.project.name;
      await page.emulateMedia({ colorScheme });
      const followed: unknown[] = [];
      await page.route("**/api/pulse", (route) => {
        followed.push(route.request().postDataJSON());
        return route.fulfill({ json: { status: "confirmed", confirmed: 2, changed: 0 } });
      });
      await page.goto(`/updates/accurate#t=${token}`);
      await expect(page.getByRole("heading", { level: 1, name: "Confirm Your Public Listings" })).toBeVisible();
      await expect(page.getByText(/Nothing is published or withdrawn/u)).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
      expect(followed).toEqual([]);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`accurate-${width}-${colorScheme}.png`) });
      await page.getByRole("button", { name: "Still Accurate" }).click();
      await expect(page.locator(".rc-notice[role=status]")).toHaveText("Confirmed all 2 listings. Thank you.");
      expect(followed).toEqual([{ action: "accurate", token }]);
      await expect(page.getByRole("button", { name: "Still Accurate" })).toBeHidden();
      await page.screenshot({ path: testInfo.outputPath(`accurate-done-${width}-${colorScheme}.png`) });
      await page.goto("/updates/unsubscribe");
      await expect(page.getByText("This link is missing its code. Open it again from the email, all in one piece.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Unsubscribe" })).toHaveCount(0);
    });
  }
}
