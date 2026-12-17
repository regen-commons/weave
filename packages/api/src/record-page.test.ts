import assert from "node:assert/strict";
import test from "node:test";
import { previewLine, previewTags, PUBLIC_ORIGIN, withPagePreview, type PagePreview } from "./page-preview.ts";
import { projectPassages, projectSlug, projectUriOf, type PublicProjectCard } from "./public-projects-contract.ts";
import { createRecordPageHandler, parseRecordPreviews, recordAsk, type RecordPreviews } from "./record-page-http.ts";

const URI = "at://did:plc:c5lypin6swijs33nusbbtxfs/org.hypercerts.collection/3n2t7jfkyl72j";
const SLUG = "c5lypin6swijs33nusbbtxfs-3n2t7jfkyl72j";

// The built page as the app's build hands it over: Home's preview after the description, then the assets.
const home: PagePreview = {
  title: "Weave: find partners and funding for regenerative work", description: "Describe your initiative once.",
  url: `${PUBLIC_ORIGIN}/`, image: `${PUBLIC_ORIGIN}/share/home.png`, imageAlt: "Find partners. Weave, part of Regen Commons.",
};
const TEMPLATE = withPagePreview(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="description" content="Find partners and funding for regenerative work.">
    <title>Weave</title>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`, home);

const section = (name: "funding" | "initiatives", title: string): PagePreview => ({
  title, description: `${title} on Weave.`, url: `${PUBLIC_ORIGIN}/${name}`, image: `${PUBLIC_ORIGIN}/share/${name}.png`,
  imageAlt: `${title}. Weave, part of Regen Commons.`,
});
const PREVIEWS: RecordPreviews = parseRecordPreviews({
  sections: { funding: section("funding", "Funding | Weave"), initiatives: section("initiatives", "Initiatives | Weave") },
  crumbs: { funding: { trail: [{ label: "Funding", href: "/funding" }], current: "Opportunity" }, initiatives: { trail: [{ label: "Initiatives", href: "/initiatives" }], current: "Initiative" } },
  pages: [`${PUBLIC_ORIGIN}/`, `${PUBLIC_ORIGIN}/funding`],
  funds: {
    "local-people-powered": {
      name: "People Powered", description: "Participatory climate policy training with conditional implementation funding.",
      programs: [
        { id: "people-powered-cda-2027", name: "Climate Democracy Accelerator, March 2027 cohort" },
        { id: "people-powered-hub", name: "Participatory Budgeting Hub" },
      ],
    },
    recxmWk9XCOOqAGIH: { name: "A Team Foundation (UK)", description: "", programs: [] },
  },
});
const card: PublicProjectCard = {
  uri: URI, name: "Serpentine <Food> Forest",
  passages: ["Rewilding degraded farm land into a self sustaining fo...", "Rewilding degraded farm land into a self sustaining food forest."],
  sharedAt: "2026-11-21T13:30:53.072000Z", checkedAt: "2026-11-22T04:18:29.205000Z",
  sourceUrl: `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?uri=${encodeURIComponent(URI)}`, publisher: "Matt",
};

const meta = (html: string, key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`).exec(html)?.[1];
const handler = (over: Partial<Parameters<typeof createRecordPageHandler>[0]> = {}) => createRecordPageHandler({
  template: async () => TEMPLATE, previews: async () => PREVIEWS, project: async (uri) => (uri === URI ? card : null), ...over,
});
const get = (search: string, h = handler()) => h(new Request(`${PUBLIC_ORIGIN}/api/record-page${search}`));

test("a page's preview replaces the one it had, ahead of the assets, with every word written safely", () => {
  const page = withPagePreview(TEMPLATE, { ...home, title: `Seeds & "soil" <now>`, url: `${PUBLIC_ORIGIN}/funding/x` });
  assert.equal(page.match(/property="og:title"/g)?.length, 1, "Home's preview is gone");
  assert.equal(page.match(/name="twitter:image"/g)?.length, 1);
  assert.ok(page.includes("<title>Seeds &amp; &quot;soil&quot; &lt;now&gt;</title>"));
  assert.equal(meta(page, "og:url"), `${PUBLIC_ORIGIN}/funding/x`);
  assert.ok(page.indexOf('property="og:image"') < page.indexOf("<script"), "the preview comes before the scripts");
  assert.equal(previewTags(home).length, 15);
  assert.throws(() => withPagePreview("<html><head></head></html>", home), /Expected one match/);
  // Only the tags a preview writes are replaced; one written into the page by hand stays.
  const own = withPagePreview(TEMPLATE.replace("<title>", `<meta property="og:locale" content="en_GB">\n    <title>`), home);
  assert.ok(own.includes('<meta property="og:locale" content="en_GB">'));
  assert.equal(previewLine("  a   b "), "a b");
  assert.ok(previewLine("word ".repeat(80)).endsWith("…") && previewLine("word ".repeat(80)).length <= 160);
});

test("a project's address names it back, and its words are said once", () => {
  assert.equal(projectSlug(URI), SLUG);
  assert.equal(projectUriOf(SLUG), URI);
  for (const other of ["at://did:web:example.org/org.hypercerts.collection/3n2t7jfkyl72j", `${URI}/x`, "https://example.org"])
    assert.equal(projectSlug(other), null, other);
  for (const slug of ["orchard", `${SLUG}-x`, SLUG.toUpperCase()]) assert.equal(projectUriOf(slug), null, slug);
  assert.deepEqual(projectPassages(card), ["Rewilding degraded farm land into a self sustaining food forest."]);
});

test("only an address the app could open names a record, and a program only when it is well formed", () => {
  const ask = (search: string) => recordAsk(new URL(`${PUBLIC_ORIGIN}/api/record-page${search}`));
  assert.deepEqual(ask("?kind=funding&id=local-people-powered&program=people-powered-cda-2027"),
    { kind: "funding", id: "local-people-powered", program: "people-powered-cda-2027" });
  // The program is read as the app reads it, the first one given; one the fund lacks is looked up and not found.
  assert.deepEqual(ask("?kind=funding&id=recxmWk9XCOOqAGIH&program=%3Cx%3E"), { kind: "funding", id: "recxmWk9XCOOqAGIH", program: "<x>" });
  assert.deepEqual(ask("?kind=funding&id=local-people-powered&program=a&program=b"), { kind: "funding", id: "local-people-powered", program: "a" });
  assert.deepEqual(ask("?kind=funding&id=recxmWk9XCOOqAGIH"), { kind: "funding", id: "recxmWk9XCOOqAGIH", program: null });
  assert.deepEqual(ask(`?kind=initiative&id=${SLUG}`), { kind: "initiative", id: SLUG, uri: URI });
  for (const bad of ["", "?kind=funding", "?kind=funding&id=a/b", "?kind=funding&id=..", "?kind=initiative&id=orchard", "?kind=other&id=x"])
    assert.equal(ask(bad), null, bad);
});

test("a fund, a program and an initiative each get their own words at their own address", async () => {
  const program = await get("?kind=funding&id=local-people-powered&program=people-powered-cda-2027&sort=fit");
  assert.equal(program.status, 200);
  assert.equal(program.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(program.headers.get("cdn-cache-control"), "public, max-age=300, stale-while-revalidate=600");
  const programPage = await program.text();
  assert.equal(meta(programPage, "og:title"), "Climate Democracy Accelerator, March 2027 cohort | Weave");
  assert.equal(meta(programPage, "og:description"), "People Powered: Participatory climate policy training with conditional implementation funding.");
  assert.equal(meta(programPage, "og:url"), `${PUBLIC_ORIGIN}/funding/local-people-powered?program=people-powered-cda-2027`, "no working query");
  assert.equal(meta(programPage, "og:image"), `${PUBLIC_ORIGIN}/share/funding.png`);
  assert.ok(programPage.includes('<script type="module" crossorigin src="/assets/index-abc.js"></script>'), "the same app");

  // As in the app: a fund's bare address opens its first program, and a program it lacks opens nothing.
  const first = await (await get("?kind=funding&id=local-people-powered")).text();
  assert.equal(meta(first, "og:title"), "Climate Democracy Accelerator, March 2027 cohort | Weave");
  assert.ok(first.includes(`<link rel="canonical" href="${PUBLIC_ORIGIN}/funding/local-people-powered?program=people-powered-cda-2027">`),
    "both addresses name one canonical");
  for (const program of ["gone", "", "%3Cx%3E"]) {
    const gone = await get(`?kind=funding&id=local-people-powered&program=${program}`);
    assert.equal(gone.status, 404, program);
    const page = await gone.text();
    assert.equal(meta(page, "og:title"), "Funding | Weave", program);
    assert.ok(!page.includes('rel="canonical"') && !page.includes("ld+json"), "a missing record names no page");
  }
  const fund = await (await get("?kind=funding&id=recxmWk9XCOOqAGIH")).text();
  assert.equal(meta(fund, "og:title"), "A Team Foundation (UK) | Weave");
  assert.equal(meta(fund, "og:description"), "Funding for regenerative work from A Team Foundation (UK).");
  assert.equal(meta(fund, "og:url"), `${PUBLIC_ORIGIN}/funding/recxmWk9XCOOqAGIH`);

  const initiative = await get(`?kind=initiative&id=${SLUG}`);
  assert.equal(initiative.status, 200);
  const initiativePage = await initiative.text();
  assert.equal(meta(initiativePage, "og:title"), "Serpentine &lt;Food&gt; Forest | Weave");
  assert.equal(meta(initiativePage, "og:description"), "Rewilding degraded farm land into a self sustaining food forest.");
  assert.equal(meta(initiativePage, "og:url"), `${PUBLIC_ORIGIN}/initiatives/${SLUG}`);
  assert.equal(meta(initiativePage, "og:image"), `${PUBLIC_ORIGIN}/share/initiatives.png`);
});

test("a record that is not there gets its section's preview with 404, and a failed lookup is tried again", async () => {
  const gone = await get("?kind=funding&id=not-in-catalog");
  assert.equal(gone.status, 404);
  assert.equal(meta(await gone.text(), "og:title"), "Funding | Weave");
  const withdrawn = await get("?kind=initiative&id=vxghsglzk24hbujvq6mvgsp5-3n2r2joirt226");
  assert.equal(withdrawn.status, 404);
  assert.equal(meta(await withdrawn.text(), "og:title"), "Initiatives | Weave");
  const nothing = await get("?kind=initiative&id=orchard");
  assert.equal(nothing.status, 404);
  assert.equal(meta(await nothing.text(), "og:title"), home.title, "the app's own page, unchanged");

  const down = await get(`?kind=initiative&id=${SLUG}`, handler({ project: async () => { throw Error("public_projects_unavailable"); } }));
  assert.deepEqual([down.status, down.headers.get("cache-control"), down.headers.get("cdn-cache-control")], [200, "no-store", null]);
  assert.equal(meta(await down.text(), "og:title"), "Initiatives | Weave");
  const noPreviews = await get("?kind=funding&id=local-people-powered", handler({ previews: async () => { throw Error("missing"); } }));
  assert.deepEqual([noPreviews.status, noPreviews.headers.get("cache-control")], [200, "no-store"]);
  assert.equal(meta(await noPreviews.text(), "og:title"), home.title);
  const oddPage = await get("?kind=funding&id=local-people-powered", handler({ template: async () => "<html>no head</html>" }));
  assert.deepEqual([oddPage.status, oddPage.headers.get("cache-control"), await oddPage.text()], [200, "no-store", "<html>no head</html>"]);
  const noPage = await get("?kind=funding&id=local-people-powered", handler({ template: async () => { throw Error("missing"); } }));
  assert.deepEqual([noPage.status, noPage.headers.get("location"), noPage.headers.get("cache-control")], [307, "/funding", "no-store"]);
  const noPageInitiative = await get(`?kind=initiative&id=${SLUG}`, handler({ template: async () => { throw Error("missing"); } }));
  assert.equal(noPageInitiative.headers.get("location"), "/initiatives", "the list the person was going to see");
  const post = await handler()(new Request(`${PUBLIC_ORIGIN}/api/record-page?kind=funding&id=x`, { method: "POST" }));
  assert.deepEqual([post.status, post.headers.get("allow")], [405, "GET, HEAD"]);
});

test("a project lookup that hangs does not hold the page: it goes out with the section's preview", async () => {
  const started = Date.now();
  const stuck = await get(`?kind=initiative&id=${SLUG}`, handler({ project: () => new Promise(() => {}), lookupTimeoutMs: 50 }));
  assert.ok(Date.now() - started < 1000, "answered at the deadline, not after the function's limit");
  assert.deepEqual([stuck.status, stuck.headers.get("cache-control")], [200, "no-store"]);
  assert.equal(meta(await stuck.text(), "og:title"), "Initiatives | Weave");
});

test("HEAD gets the same answer without a body, and a doubled kind or id names no record", async () => {
  const head = await handler()(new Request(`${PUBLIC_ORIGIN}/api/record-page?kind=funding&id=local-people-powered`, { method: "HEAD" }));
  assert.deepEqual([head.status, head.headers.get("content-type"), head.headers.get("cdn-cache-control"), await head.text()],
    [200, "text/html; charset=utf-8", "public, max-age=300, stale-while-revalidate=600", ""]);
  // Vercel adds kind and id to the address's own query, so an address carrying its own could otherwise
  // preview one record while the app opens another.
  const ask = (search: string) => recordAsk(new URL(`${PUBLIC_ORIGIN}/api/record-page${search}`));
  assert.equal(ask("?kind=funding&id=local-people-powered&id=recxmWk9XCOOqAGIH"), null);
  assert.equal(ask(`?kind=funding&id=local-people-powered&kind=initiative`), null);
  const doubled = await get("?id=recxmWk9XCOOqAGIH&kind=funding&id=local-people-powered");
  assert.equal(doubled.status, 404);
});

test("the build's record previews are read only as the build writes them", () => {
  const crumbs = { trail: [{ label: "Funding", href: "/funding" }], current: "Opportunity" };
  const base = {
    sections: { funding: section("funding", "Funding | Weave"), initiatives: section("initiatives", "Initiatives | Weave") },
    crumbs: { funding: crumbs, initiatives: crumbs }, pages: [], funds: {},
  };
  assert.deepEqual(Object.keys(parseRecordPreviews(base).funds), []);
  for (const bad of [
    null, {}, { ...base, funds: null },
    { ...base, funds: { "a/b": { name: "x", description: "", programs: [] } } },
    { ...base, funds: { a: { name: "", description: "", programs: [] } } },
    { ...base, funds: { a: { name: "x", description: "", programs: [{ id: "<p>", name: "y" }] } } },
    { ...base, funds: { a: { name: "x", description: "", programs: [{ id: "p", name: "y" }, { id: "p", name: "z" }] } } },
    { ...base, funds: { a: { name: "x", description: null, programs: [] } } },
    { ...base, pages: [`https://evil.example/`] }, { ...base, pages: null },
    { ...base, sections: { ...base.sections, funding: { ...section("funding", "Funding"), image: "https://evil.example/x.png" } } },
    // A breadcrumb links only within the site, with words, and the trail is short.
    { ...base, crumbs: undefined }, { ...base, crumbs: { funding: crumbs } },
    ...["//evil.example", "https://evil.example/", "javascript:alert(1)", "/a b", ""].map((href) =>
      ({ ...base, crumbs: { ...base.crumbs, funding: { ...crumbs, trail: [{ label: "Funding", href }] } } })),
    { ...base, crumbs: { ...base.crumbs, funding: { ...crumbs, trail: [{ label: "", href: "/funding" }] } } },
    { ...base, crumbs: { ...base.crumbs, funding: { ...crumbs, current: "" } } },
    { ...base, crumbs: { ...base.crumbs, funding: { ...crumbs, trail: Array(5).fill(crumbs.trail[0]) } } },
  ]) assert.throws(() => parseRecordPreviews(bad), /invalid_record_previews|Invalid URL/u, JSON.stringify(bad));
  // An identifier that names a property every object has is still only a fund the build wrote.
  assert.equal(parseRecordPreviews(base).funds["constructor"], undefined);
});

test("a record's page names its one address as canonical and says what it is, only from the record", async () => {
  const ld = (html: string) => JSON.parse(/<script type="application\/ld\+json">(.*)<\/script>/u.exec(html)![1]!) as Record<string, any>;
  const program = await (await get("?kind=funding&id=local-people-powered&program=people-powered-hub")).text();
  assert.ok(program.includes(`<link rel="canonical" href="${PUBLIC_ORIGIN}/funding/local-people-powered?program=people-powered-hub">`));
  assert.deepEqual(ld(program), {
    "@context": "https://schema.org", "@type": "WebPage", url: `${PUBLIC_ORIGIN}/funding/local-people-powered?program=people-powered-hub`,
    name: "Participatory Budgeting Hub", description: meta(program, "og:description"),
    isPartOf: { "@type": "WebSite", name: "Weave", url: `${PUBLIC_ORIGIN}/` },
    about: {
      // The catalog's words describe the fund, so they are the fund's here, not the program's.
      "@type": "FundingScheme", name: "Participatory Budgeting Hub",
      parentOrganization: {
        "@type": "Organization", name: "People Powered",
        description: "Participatory climate policy training with conditional implementation funding.",
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(ld(program)), /eligib|apply|award|amount/iu, "nothing about who may apply");

  const initiative = await (await get(`?kind=initiative&id=${SLUG}`)).text();
  assert.equal(initiative.match(/rel="canonical"/g)?.length, 1);
  const about = ld(initiative).about;
  assert.deepEqual(about, { "@type": "Project", name: "Serpentine <Food> Forest", description: "Rewilding degraded farm land into a self sustaining food forest." });
  assert.ok(!initiative.includes("<Food>"), "the name cannot open markup, in the head or the JSON-LD");
  assert.ok(initiative.includes("Serpentine \\u003cFood\\u003e Forest"));

  // A shell that already names a canonical, as the main pages may, gives it up for the record's own.
  const shell = TEMPLATE.replace("<title>", `<link rel="canonical" href="${PUBLIC_ORIGIN}/">\n    <title>`);
  const own = await (await get("?kind=funding&id=recxmWk9XCOOqAGIH", handler({ template: async () => shell }))).text();
  assert.equal(own.match(/rel="canonical"/g)?.length, 1);
  assert.ok(own.includes(`<link rel="canonical" href="${PUBLIC_ORIGIN}/funding/recxmWk9XCOOqAGIH">`));
  // A canonical written another way, or JSON-LD already there, gives way too.
  const other = TEMPLATE.replace("<title>", `<link href="${PUBLIC_ORIGIN}/" rel='canonical' />\n    <script type='application/ld+json'>{"a":1}</script>\n    <title>`);
  const replaced = await (await get("?kind=funding&id=recxmWk9XCOOqAGIH", handler({ template: async () => other }))).text();
  assert.deepEqual([replaced.match(/canonical/g)?.length, replaced.match(/ld\+json/g)?.length, replaced.includes('{"a":1}')], [1, 1, false]);
  // A record that is not there, or could not be looked up, names no page, not even its section.
  const missing = await (await get("?kind=funding&id=nope", handler({ template: async () => shell }))).text();
  assert.ok(!missing.includes('rel="canonical"') && !missing.includes("ld+json"));
  const down = await (await get(`?kind=initiative&id=${SLUG}`, handler({ project: async () => { throw Error("down"); } }))).text();
  assert.equal(meta(down, "og:title"), "Initiatives | Weave");
  assert.ok(!down.includes('rel="canonical"') && !down.includes("ld+json"));
  // A place its publisher gave becomes the project's location.
  const placed = await (await get(`?kind=initiative&id=${SLUG}`, handler({ project: async () => ({ ...card, place: "Serpentine, WA" }) }))).text();
  assert.equal(ld(placed).about.location, "Serpentine, WA");
});

test("a page search engines should leave out says noindex and names no canonical address", () => {
  const data = { "@context": "https://schema.org", "@type": "WebPage" };
  const page = withPagePreview(TEMPLATE.replace("<title>", `<meta name='robots' content='all'>\n    <title>`), home, { indexed: false, structuredData: data });
  assert.equal(page.match(/name="robots"/g)?.length, 1);
  assert.ok(page.includes('<meta name="robots" content="noindex">') && !page.includes("content='all'"), "the one robots tag is this module's");
  assert.ok(!page.includes('rel="canonical"') && !page.includes("ld+json"));
  assert.equal(meta(page, "og:title"), home.title, "its preview still shows where it is shared");
  // Indexed is the default, and an indexed page carries no robots tag at all.
  const indexed = withPagePreview(page, home);
  assert.ok(!indexed.includes('name="robots"') && indexed.includes('rel="canonical"'));
});

test("record pages carry their page module preloads when configured", async () => {
  const withHints = parseRecordPreviews({
    ...PREVIEWS,
    hints: {
      funding: ["/assets/Opportunity-a1.js"],
      initiatives: ["/assets/RecordDetail-b2.js"],
    },
  });
  const h = handler({ previews: async () => withHints });
  const fundHtml = await (await get("?kind=funding&id=local-people-powered", h)).text();
  assert.ok(fundHtml.includes('<link rel="modulepreload" crossorigin href="/assets/Opportunity-a1.js">'));
  assert.ok(!fundHtml.includes("RecordDetail-b2.js"));
  const initHtml = await (await get(`?kind=initiative&id=${SLUG}`, h)).text();
  assert.ok(initHtml.includes('<link rel="modulepreload" crossorigin href="/assets/RecordDetail-b2.js">'));
  assert.ok(!initHtml.includes("Opportunity-a1.js"));
  assert.throws(() => parseRecordPreviews({ ...PREVIEWS, hints: { funding: ["https://evil.example/a.js"], initiatives: [] } }), /invalid_record_previews/);
});
