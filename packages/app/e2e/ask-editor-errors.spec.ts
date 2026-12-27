// Where the need and offer editor says what went wrong: at the field a problem is about, with the focus
// there, and in the line above its buttons for anything else (WCAG 3.3.1). The team workspace answers
// from stand-in routes; the describe step needs none.
import { expect, test, type Page } from "@playwright/test";
import { addTyped, cards, typeStepOne } from "./flow.ts";

const WORKSPACE = "00000000-0000-4000-8000-000000000011";
const UNCONFIRMED = "Saving could not be confirmed. Retry the same save.";

/** An empty team workspace this person can edit. Every save in it fails as a lost connection does. */
async function openTeamEditor(page: Page, projectTitle: string | null) {
  const saves: unknown[] = [];
  await page.route("**/api/account", (route) => route.fulfill({ json: {
    available: true, signIn: "certified", user: { id: "00000000-0000-4000-8000-000000000099" },
  } }));
  await page.route("**/api/projects", (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "team_load") return route.fulfill({ json: { saved: null, projectTitle, accessRole: "editor" } });
    if (command.action === "team_save") {
      saves.push(command);
      return route.abort("connectionfailed");
    }
    return route.fulfill({ status: 400, json: { error: "invalid_request" } });
  });
  await page.goto(`/workspaces/${WORKSPACE}`);
  await page.getByRole("button", { name: "Change Needs And Offers" }).click();
  await page.getByRole("button", { name: "Add A Need" }).click();
  return saves;
}

const words = (page: Page) => page.locator(".rc-ask-editor").getByRole("textbox", { name: "What you need" });
/** The line above the buttons, for a problem that is not about one field. */
const line = (page: Page) => page.locator(".rc-ask-editor > .rc-status-slot");
const saveToTeam = (page: Page) => page.getByRole("button", { name: "Save To Team Privately" }).click();

test.use({ serviceWorkers: "block" });

test("a lost connection after a corrected field is said above the buttons, not at the field", async ({ page }) => {
  const saves = await openTeamEditor(page, "River Keepers");
  await words(page).fill(" ");
  await saveToTeam(page);
  await expect(words(page)).toHaveAttribute("aria-invalid", "true");
  await expect(words(page)).toBeFocused();
  await expect(line(page)).toBeEmpty();

  await words(page).fill("Native seedlings");
  await saveToTeam(page);
  await expect(line(page)).toHaveText(UNCONFIRMED);
  await expect(words(page)).not.toHaveAttribute("aria-invalid");
  await expect(words(page)).toHaveAccessibleDescription(/^Up to 200 characters\.$/u);
  expect(saves).toHaveLength(1);
});

test("the same problem twice in a row takes the focus to its field both times", async ({ page }) => {
  await openTeamEditor(page, "River Keepers");
  await words(page).fill(" ");
  for (const attempt of ["first", "second"]) {
    await saveToTeam(page);
    await expect(words(page), `the ${attempt} failed save`).toBeFocused();
  }
});

test("a team entry with no initiative name says so in words", async ({ page }) => {
  const saves = await openTeamEditor(page, null);
  await words(page).fill("Native seedlings");
  await saveToTeam(page);
  await expect(line(page)).toHaveText("Add an initiative name, then try saving again.");
  expect(saves).toHaveLength(0);
});

test("on the needs step, the same problem twice takes the focus to its field both times", async ({ page }) => {
  await typeStepOne(page);
  await addTyped(page, "We need native seedlings.");
  await cards(page, "Your needs").first().getByRole("button", { name: "Change Details" }).click();
  await words(page).fill(" ");
  for (const attempt of ["first", "second"]) {
    await page.getByRole("button", { name: "Keep This Need" }).click();
    await expect(words(page), `the ${attempt} failed save`).toBeFocused();
  }
});
