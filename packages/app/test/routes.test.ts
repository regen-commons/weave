import assert from "node:assert/strict";
import { test } from "node:test";
import {
  backTarget,
  documentTitle,
  fixtureHref,
  INTAKE_STEPS,
  matchRoute,
  navLabel,
  fullVisit,
  nextVisit,
  pathTo,
  readVisit,
  recordPath,
  routeFromFragment,
  routeWith,
  ROUTES,
  sheetBackground,
  splitRoute,
  breadcrumbTrail,
} from "../src/routes.ts";

test("each route has a unique path, name and title", () => {
  for (const key of ["path", "name", "title"] as const)
    assert.equal(new Set(ROUTES.map((route) => route[key])).size, ROUTES.length, key);
  assert.deepEqual(
    INTAKE_STEPS.map((step) => step.route),
    ["initiative", "needs", "offers", "your-initiative"],
  );
});
test("the frame has four tabs, detail sheets, the person's initiative pages and Settings; saving is no longer a page", () => {
  for (const path of ["/", "/partners", "/funding", "/initiatives", "/settings", "/your-initiative", "/your-initiatives"])
    assert.ok(matchRoute(path), path);
  assert.equal(matchRoute("/save"), undefined);
  assert.equal(matchRoute("/your-initiative")?.title, "Your Initiative");
  assert.equal(matchRoute("/start/finish")?.name, "your-initiative");
  assert.equal(matchRoute("/your-initiatives")?.title, "Your Initiatives");
  // The describe step is one page (DL-110). A link to the page that checked the card opens it.
  assert.equal(matchRoute("/start/initiative/check")?.name, "initiative");
  // The address every "Start An Initiative" opens is the first focused step too: it shows step 1.
  assert.deepEqual(
    ROUTES.filter((route) => route.form).map((route) => route.name),
    ["new-initiative", "initiative", "needs", "offers"],
  );
  // A tab is a page with a section and no page above it. Pages under a tab keep it marked.
  assert.deepEqual(
    ROUTES.filter((route) => route.section && !route.parent).map((route) => route.name),
    ["home", "your-initiatives", "funding", "initiatives"],
  );
  for (const name of ["your-initiative", "partners", "settings"] as const)
    assert.equal(matchRoute(pathTo(name))?.section, "your-initiatives", name);
  assert.deepEqual(
    ROUTES.filter((route) => route.sheet).map((route) => route.name),
    ["initiative-detail", "opportunity"],
  );
});
test("navigation names a page by its short label where the title is a sentence", () => {
  assert.equal(navLabel("home"), "Home");
  assert.equal(navLabel("initiative"), "Describe Your Initiative");
  assert.equal(navLabel("funding"), "Funding");
  assert.equal(navLabel("your-initiatives"), "Your Initiatives");
});
test("a history entry's visit is read only when it names a page inside the app", () => {
  assert.deepEqual(readVisit({ from: "/funding?q=water", hops: 2 }), { from: "/funding?q=water", hops: 2 });
  for (const state of [
    null,
    undefined,
    "text",
    {},
    { from: "/funding" },
    { from: "/funding", hops: 0 },
    { from: "/funding", hops: 1.5 },
    { from: "//example.org", hops: 1 },
    { from: "https://example.org", hops: 1 },
    { from: 7, hops: 1 },
  ])
    assert.equal(readVisit(state), null, JSON.stringify(state));
});
test("a move records where it came from, and staying on a page keeps the first origin", () => {
  assert.deepEqual(nextVisit("/funding?q=water", null, "/funding/water", false), {
    from: "/funding?q=water",
    hops: 1,
  });
  // Another sheet over the same page, or a new query on the same page, is one more entry back to the same place.
  assert.deepEqual(nextVisit("/funding/water", { from: "/funding", hops: 1 }, "/funding/tools", false), {
    from: "/funding",
    hops: 2,
  });
  assert.deepEqual(
    nextVisit("/partners?state=ready", { from: "/your-initiative", hops: 1 }, "/partners?state=error", false),
    { from: "/your-initiative", hops: 2 },
  );
  // Replacing an entry leaves the page before it unchanged.
  const visit = { from: "/", hops: 1 };
  assert.equal(nextVisit("/funding", visit, "/funding?q=water", true), visit);
  assert.equal(nextVisit("/funding", null, "/funding?q=water", true), null);
});
test("a record comes up over the page it was opened from, and is a page of its own when opened from a link", () => {
  const fund = matchRoute("/funding/water")!;
  assert.deepEqual(sheetBackground(fund, { from: "/?fixture=draft", hops: 1 }), { route: "/?fixture=draft", hops: 1 });
  assert.deepEqual(sheetBackground(fund, { from: "/funding?q=water", hops: 2 }), { route: "/funding?q=water", hops: 2 });
  assert.equal(sheetBackground(fund, null), null, "a shared link, a new tab or a reloaded landing");
  // Opened from another record's own page: that page is not a list to come up over.
  assert.equal(sheetBackground(fund, { from: "/initiatives/orchard", hops: 1 }), null);
  assert.equal(sheetBackground(matchRoute("/initiatives/orchard")!, null), null);
  // View Full Details: the same address again, as a page, with its list still the way back (DL-162).
  const full = fullVisit("/initiatives/orchard", { from: "/initiatives?q=seed", hops: 1 });
  assert.deepEqual(full, { from: "/initiatives?q=seed", hops: 2, full: true });
  assert.equal(sheetBackground(matchRoute("/initiatives/orchard")!, full), null, "a page, though it was reached from inside the app");
  assert.deepEqual(readVisit({ ...full, key: "k-1" }), full, "kept when the page is reloaded");
  assert.deepEqual(readVisit({ from: "/initiatives", hops: 1, full: "yes" }), { from: "/initiatives", hops: 1 });
  // Another record opened from that page is not itself opened in full.
  assert.equal(nextVisit("/initiatives/orchard", full, "/initiatives/meadow", false)?.full, undefined);
  // As a page, a record has its list one level up, in the back link and the breadcrumbs.
  assert.deepEqual(backTarget(fund, null), { label: "Funding", href: "/funding", hops: 0 });
  assert.deepEqual(breadcrumbTrail(matchRoute("/initiatives/orchard")), [{ label: "Initiatives", href: "/initiatives" }]);
  // From another record's page, Back returns to that page, named by its list.
  assert.deepEqual(backTarget(fund, { from: "/initiatives/orchard", hops: 1 }), { label: "Initiatives", href: "/initiatives/orchard", hops: 1 });
});
test("a wide screen's breadcrumbs follow the route table, outermost first, and tabs and intake steps have none (DL-080)", () => {
  for (const path of ["/", "/funding", "/initiatives", "/your-initiatives"])
    assert.deepEqual(breadcrumbTrail(matchRoute(path)), [], path);
  // The steps of describing an initiative are a sequence the step bar already shows, not a hierarchy.
  for (const route of ROUTES.filter((route) => route.form))
    assert.deepEqual(breadcrumbTrail(route), [], route.path);
  assert.deepEqual(breadcrumbTrail(undefined), []);
  assert.deepEqual(breadcrumbTrail(matchRoute("/settings")), [{ label: "Your Initiatives", href: "/your-initiatives" }]);
  assert.deepEqual(breadcrumbTrail(matchRoute("/partners")), [
    { label: "Your Initiatives", href: "/your-initiatives" },
    { label: "Your Initiative", href: "/your-initiative" },
  ]);
  // The trail is the structure, so the way a person came never changes it; the back link's does.
  assert.equal(backTarget(matchRoute("/settings"), { from: "/funding", hops: 1 })?.label, "Funding");
  assert.equal(breadcrumbTrail(matchRoute("/settings"))[0]?.label, "Your Initiatives");
});
test("the back link returns to where the person came from, otherwise one level up", () => {
  // Tabs have no back link. A record over a page closes instead; the page keeps its own link.
  for (const path of ["/", "/funding", "/initiatives", "/your-initiatives"])
    assert.equal(backTarget(matchRoute(path), { from: "/", hops: 1 }), null, path);
  assert.equal(backTarget(undefined, null), null);
  // Opened from a link: one level up, as a new page.
  assert.deepEqual(backTarget(matchRoute("/settings"), null), {
    label: "Your Initiatives",
    href: "/your-initiatives",
    hops: 0,
  });
  assert.deepEqual(backTarget(matchRoute("/start/needs"), null), {
    label: "Describe Your Initiative",
    href: "/start/initiative",
    hops: 0,
    replace: true,
  });
  // Reached from another page: back to it, by as many entries as the visit counted.
  assert.deepEqual(backTarget(matchRoute("/settings"), { from: "/funding?q=water", hops: 2 }), {
    label: "Funding",
    href: "/funding?q=water",
    hops: 2,
  });
  // Reached from a sheet: the link names the page under it.
  assert.deepEqual(backTarget(matchRoute("/start/initiative"), { from: "/funding/water", hops: 1 }), {
    label: "Funding",
    href: "/funding/water",
    hops: 1,
  });
  // A visit that names the page itself says nothing about where the person came from.
  assert.deepEqual(backTarget(matchRoute("/partners"), { from: "/partners?state=error", hops: 1 }), {
    label: "Your Initiative",
    href: "/your-initiative",
    hops: 0,
  });
});
test("a later step of describing an initiative goes back to the step before it, whichever page came before", () => {
  // Reached from the step before: back through history, so the gesture and the link agree.
  assert.deepEqual(backTarget(matchRoute("/start/needs"), { from: "/start/initiative?fixture=draft", hops: 1 }), {
    label: "Describe Your Initiative",
    href: "/start/initiative?fixture=draft",
    hops: 1,
  });
  // Reached from an initiative's page: still the step before, in this page's place, so one more
  // Back from step 1 returns to that page.
  for (const from of ["/your-initiative", "/funding/water", "/your-initiatives", "/start/needs"])
    assert.deepEqual(backTarget(matchRoute("/start/needs"), { from, hops: 1 }), {
      label: "Describe Your Initiative",
      href: "/start/initiative",
      hops: 0,
      replace: true,
    }, from);
  // Offers is the step after needs, so it goes back to needs.
  assert.deepEqual(backTarget(matchRoute("/start/offers"), { from: "/your-initiative", hops: 1 }), {
    label: "What You Need",
    href: "/start/needs",
    hops: 0,
    replace: true,
  });
  assert.equal(backTarget(matchRoute("/start/offers"), { from: "/start/needs?fixture=draft", hops: 1 })?.hops, 1);
  // The first step returns to where the person came from, as before.
  assert.deepEqual(backTarget(matchRoute("/start/initiative"), { from: "/your-initiative", hops: 1 }), {
    label: "Your Initiative",
    href: "/your-initiative",
    hops: 1,
  });
  // It never goes back on into the steps it starts.
  assert.deepEqual(backTarget(matchRoute("/start/initiative"), { from: "/start/needs", hops: 1 }), {
    label: "Home",
    href: "/",
    hops: 0,
  });
  // The last step is also an initiative's own page, so it keeps the way the person came.
  assert.deepEqual(backTarget(matchRoute("/your-initiative"), { from: "/start/offers", hops: 1 }), {
    label: "What You Can Offer",
    href: "/start/offers",
    hops: 1,
  });
  assert.equal(backTarget(matchRoute("/your-initiative"), { from: "/your-initiatives", hops: 1 })?.label, "Your Initiatives");
});
test("details resolve validated identifiers, preserve section cues and accept a trailing slash", () => {
  assert.equal(matchRoute("/initiatives/orchard/")?.id, "orchard");
  assert.equal(matchRoute("/initiatives/orchard")?.section, "initiatives");
  assert.equal(matchRoute("/funding/water")?.name, "opportunity");
  assert.equal(matchRoute("/funding/recCapital_ID")?.id, "recCapital_ID");
  for (const path of ["/initiatives/a/b", "/funding/%2F", "/start", "/funding-commons"])
    assert.equal(matchRoute(path), undefined, path);
  assert.equal(recordPath("initiative", "orchard"), "/initiatives/orchard");
  assert.throws(() => recordPath("funding", "../outside"));
  assert.throws(() => pathTo("opportunity"));
});
test("earlier browsing links still resolve to their new section", () => {
  assert.equal(matchRoute("/matches")?.name, "partners");
  assert.equal(matchRoute("/directory")?.name, "funding");
  assert.equal(pathTo("funding"), "/funding");
  assert.equal(documentTitle(matchRoute("/partners")), "Partners | Weave");
  assert.equal(documentTitle(matchRoute("/")), "Weave");
  assert.equal(documentTitle(undefined), "Page Not Found | Weave");
});
test("fixture navigation preserves only example controls on internal development links", () => {
  assert.equal(
    fixtureHref("/settings", "?fixture=private&state=long&secret=not-forwarded", true),
    "/settings?fixture=private&state=long",
  );
  assert.equal(
    fixtureHref("/funding?state=ready", "?fixture=shared&state=error", true),
    "/funding?state=ready&fixture=shared",
  );
  assert.equal(
    fixtureHref("/start/initiative/check", "?fixture=draft&view=correcting", true),
    "/start/initiative/check?fixture=draft&view=correcting",
  );
  assert.equal(
    fixtureHref("/your-initiative", "?fixture=published&certified=fail", true),
    "/your-initiative?fixture=published&certified=fail",
  );
  assert.equal(
    fixtureHref("/your-initiatives", "?fixture=returning&projects=none", true),
    "/your-initiatives?fixture=returning&projects=none",
  );
  assert.equal(
    fixtureHref("/start/needs", "?fixture=returning&speech=setup", true),
    "/start/needs?fixture=returning&speech=setup",
    "the example browser's speech answer follows the person between pages",
  );
  for (const href of ["https://example.org", "//example.org", "#main"])
    assert.equal(fixtureHref(href, "?fixture=shared", true), href);
  assert.equal(fixtureHref("/settings", "?fixture=shared", false), "/settings");
});
test("the prototype build reads its route from the fragment and never leaves the app", () => {
  assert.equal(routeFromFragment("#/your-initiative?fixture=draft"), "/your-initiative?fixture=draft");
  assert.equal(routeFromFragment("/partners"), "/partners");
  for (const fragment of ["", "#", "#keep-card", "#//example.org/path", "#https://example.org"])
    assert.equal(routeFromFragment(fragment), "/", fragment);
  assert.deepEqual(splitRoute("/funding?q=water&fixture=draft"), { pathname: "/funding", search: "?q=water&fixture=draft" });
  assert.deepEqual(splitRoute("/"), { pathname: "/", search: "" });
  assert.equal(routeWith("/partners?fixture=private&state=error", "state", "ready"), "/partners?fixture=private&state=ready");
  assert.equal(
    routeWith("/start/initiative?fixture=draft", "view", "review", "/start/initiative/check"),
    "/start/initiative/check?fixture=draft&view=review",
  );
});

test("a team workspace opens only from a canonical workspace identifier", async () => {
  const { teamWorkspacePath } = await import("../src/routes.ts");
  const { returnTask } = await import("../../api/src/sign-in.ts");
  const id = "31000000-0000-4000-8000-000000000001";
  const path = teamWorkspacePath(id);
  assert.equal(matchRoute(path)?.name, "team-workspace");
  assert.equal(matchRoute(path)?.id, id);
  // Until it opens the workspace has no name of its own; then the page names its initiative.
  assert.equal(documentTitle(matchRoute(path)), "Team Workspace | Weave");
  assert.equal(documentTitle(matchRoute(path), "Watershed Team"), "Watershed Team | Weave");
  assert.deepEqual(breadcrumbTrail(matchRoute(path)), [{ label: "Your Initiatives", href: "/your-initiatives" }]);
  assert.equal(returnTask(path), path);
  for (const value of ["/workspaces/unknown", `${path}/other`, `${path}?return=//example.org`]) {
    assert.equal(matchRoute(value), undefined);
    assert.throws(() => returnTask(value), { code: "invalid_return_task" });
  }
});
