import assert from "node:assert/strict";
import test from "node:test";
import type { CertifiedProjectProvider } from "./certified-project-provider.ts";
import { NO_PROJECT_DETAIL, ownActivityKey, projectDetail, readProjectDetail, type ProjectRecords } from "./project-detail.ts";
import { parseAboutBlocks, parseLanguages, parsePublicInitiativeWork, parsePublisherAbout } from "./public-initiative-contract.ts";

// Synthetic records only.
const did = "did:plc:fixtureinitiativeaaaaaaa";
const rkey = "3m6bq4seedlib";
const uri = `at://${did}/org.hypercerts.collection/${rkey}`;
const activityUri = `at://${did}/org.hypercerts.claim.activity/3m6bq4seedact`;
const cid = "bafyrei" + "l".repeat(52);

const collection = (value: Record<string, unknown> = {}) => ({
  $type: "org.hypercerts.collection", type: "project", title: "Seed library", createdAt: "2026-11-01T00:00:00.000Z",
  items: [{ itemIdentifier: { uri: activityUri, cid } }], ...value,
});
const organization = (value: Record<string, unknown> = {}) =>
  ({ $type: "app.certified.actor.organization", createdAt: "2026-09-02T10:00:00.000Z", ...value });
const profile = (value: Record<string, unknown> = {}) => ({ $type: "app.certified.actor.profile", createdAt: "2026-09-02T10:00:00.000Z", ...value });
const activity = (value: Record<string, unknown> = {}) => ({
  $type: "org.hypercerts.claim.activity", title: "Seed library", shortDescription: "We lend seeds.", createdAt: "2026-11-01T00:00:00.000Z", ...value,
});
const records = (value: Partial<ProjectRecords>): ProjectRecords =>
  ({ collection: collection(), organization: null, profile: null, activity: null, ...value });
const leaflet = (...blocks: Record<string, unknown>[]) =>
  ({ $type: "pub.leaflet.pages.linearDocument", blocks: blocks.map((block) => ({ block })) });
const text = (plaintext: string) => ({ $type: "pub.leaflet.blocks.text", plaintext });
const header = (plaintext: string) => ({ $type: "pub.leaflet.blocks.header", level: 2, plaintext });
const list = (...children: unknown[]) => ({ $type: "pub.leaflet.blocks.unorderedList", children });
const item = (plaintext: string, children?: unknown[]) => ({ content: text(plaintext), ...(children ? { children } : {}) });

test("a Leaflet description keeps its headings, text and lists in order, and leaves out contact details, images and members' text", () => {
  const detail = projectDetail(records({ collection: collection({
    shortDescription: "A seed library for the valley…",
    description: leaflet(
      header("What we do"),
      text("A seed library for the valley, run by neighbours. Write to seeds@example.org to borrow. Read more at https://seeds.example.org."),
      { $type: "pub.leaflet.blocks.image", image: { ref: "x" }, alt: "Seeds" },
      text("Call +44 20 7946 0958 any day.\n\nWe meet on Saturdays."),
      list(item("Tomatoes", [item("Heirloom kinds")]), item("Beans"), { content: { $type: "pub.leaflet.blocks.image" } }),
      header("Nothing under this"),
      { $type: "pub.leaflet.blocks.membersOnlyDelimiter" },
      text("Only for members."),
    ),
  }) }));
  assert.deepEqual(detail.about, [
    { kind: "heading", text: "What we do" },
    { kind: "paragraph", text: "A seed library for the valley, run by neighbours. Read more at https://seeds.example.org." },
    { kind: "paragraph", text: "We meet on Saturdays." },
    { kind: "item", text: "Tomatoes" },
    { kind: "item", text: "Heirloom kinds" },
    { kind: "item", text: "Beans" },
  ], "the short description the long one goes on from is said once, and a heading with nothing under it is left out");
  assert.deepEqual(parseAboutBlocks(detail.about), detail.about, "the page's contract reads what the reader gives");
});

test("plain text becomes paragraphs and list items, and a short description that adds to it comes first", () => {
  const detail = projectDetail(records({ collection: collection({
    shortDescription: "Seeds for everyone.",
    description: { $type: "org.hypercerts.defs#descriptionString", value: "We lend seeds.\nYou return some.\n\n- Tomatoes\n* Beans\n2. Squash\n\nThanks​ to all\u0007." },
  }) }));
  assert.deepEqual(detail.about, [
    { kind: "paragraph", text: "Seeds for everyone." },
    { kind: "paragraph", text: "We lend seeds. You return some." },
    { kind: "item", text: "Tomatoes" },
    { kind: "item", text: "Beans" },
    { kind: "item", text: "Squash" },
    { kind: "paragraph", text: "Thanks to all ." },
  ]);
  // A description held in another record is not followed, so the short description stands alone.
  assert.deepEqual(projectDetail(records({ collection: collection({ shortDescription: "Seeds.",
    description: { $type: "com.atproto.repo.strongRef", uri: "at://x", cid } }) })).about, [{ kind: "paragraph", text: "Seeds." }]);
  assert.equal(projectDetail(records({})).about, undefined, "a project with no words of its own has no about");
});

test("the activity adds its own name, words and dates only where they add to the project's", () => {
  const same = projectDetail(records({ collection: collection({ shortDescription: "We lend seeds." }), activity: activity() }));
  assert.equal(same.work, undefined, "a name and words the project already says add nothing");
  const work = projectDetail(records({ activity: activity({
    title: "Saturday seed swaps", shortDescription: "Neighbours swap seeds every Saturday.",
    startDate: "2025-03-01T00:00:00+02:00", endDate: "2024-01-01T00:00:00Z",
  }) })).work;
  assert.deepEqual(work, { title: "Saturday seed swaps", summary: "Neighbours swap seeds every Saturday.", startDate: "2025-02-28T22:00:00.000Z" },
    "an end before the start is left out");
  assert.deepEqual(parsePublicInitiativeWork(work), work);
  assert.deepEqual(projectDetail(records({ activity: activity({ startDate: "2025-03-01T00:00:00Z", endDate: "2026-03-01T00:00:00Z" }) })).work,
    { summary: "We lend seeds.", startDate: "2025-03-01T00:00:00.000Z", endDate: "2026-03-01T00:00:00.000Z" });
  assert.equal(projectDetail(records({ activity: { ...activity({ startDate: "soon" }), $type: "app.example.other" } })).work, undefined);
});

test("the publisher's own words, founding and links come from its organization, or its profile where that has none", () => {
  const detail = projectDetail(records({
    organization: organization({
      longDescription: { $type: "org.hypercerts.defs#descriptionString", value: "Neighbours who keep seeds.\n\nEmail hello@example.org." },
      foundedDate: "2019-04-01T00:00:00.000Z",
      urls: [
        { url: "https://seeds.example.org/", label: "  Website  " },
        { url: "https://seeds.example.org/", label: "Again" },
        { url: "https://social.example.org/@seeds" },
        { url: "https://long.example.org/", label: "x".repeat(81) },
        { url: "https://override.example.org/", label: "‮evil" },
        { url: "ftp://files.example.org/", label: "Files" },
      ],
    }),
    profile: profile({ description: "Not used: the organization speaks for itself.", website: "https://home.example.org/" }),
  }));
  assert.deepEqual(detail.publisherAbout, ["Neighbours who keep seeds."]);
  assert.deepEqual(parsePublisherAbout(detail.publisherAbout), detail.publisherAbout);
  assert.equal(detail.founded, "2019-04-01T00:00:00.000Z");
  assert.deepEqual(detail.links, [
    { label: "Website", url: "https://seeds.example.org/" },
    { label: "social.example.org", url: "https://social.example.org/@seeds" },
    { label: "long.example.org", url: "https://long.example.org/" },
    { label: "override.example.org", url: "https://override.example.org/" },
    { label: "home.example.org", url: "https://home.example.org/" },
  ]);
  const person = projectDetail(records({ profile: profile({ description: "I grow beans.", website: "javascript:alert(1)" }) }));
  assert.deepEqual(person.publisherAbout, ["I grow beans."]);
  assert.deepEqual(person.links, []);
  assert.equal(person.founded, undefined);
});

test("languages are canonical tags, and a collection or publisher a page may not show gives nothing", () => {
  const detail = projectDetail(records({ collection: collection({ langs: ["pt-br", "EN", "not a tag!", "es"] }) }));
  assert.deepEqual(detail.languages, ["pt-BR", "en", "es"].slice(0, 2), "only the first three entries are read");
  assert.deepEqual(parseLanguages(detail.languages), detail.languages);
  for (const hidden of [
    records({ collection: collection({ type: "favorites" }) }),
    records({ collection: collection({ visibility: "unlisted" }) }),
    records({ collection: { ...collection(), $type: "app.example.other" } }),
    records({ collection: null }),
    records({ organization: organization({ visibility: "unlisted" }) }),
    records({ organization: organization({ unlisted: true }) }),
    records({ organization: { $type: "app.example.other" } }),
  ]) assert.deepEqual(projectDetail(hidden), NO_PROJECT_DETAIL);
});

test("the activity read is the collection's first own one, never another account's", () => {
  assert.equal(ownActivityKey(collection(), did), "3m6bq4seedact");
  assert.equal(ownActivityKey(collection({ items: [{ itemIdentifier: { uri: "at://did:plc:someoneelseaaaaaaaaaaaaa/org.hypercerts.claim.activity/3m6bq4seedact" } }] }), did), null);
  assert.equal(ownActivityKey(collection({ items: "x" }), did), null);
});

test("the reader asks only the project's own repository, and a late activity costs only the work", async () => {
  const reads: string[] = [];
  const stored: Record<string, Record<string, unknown>> = {
    "org.hypercerts.collection": collection({ shortDescription: "Seeds for everyone." }),
    "app.certified.actor.organization": organization({ foundedDate: "2019-04-01T00:00:00.000Z" }),
    "app.certified.actor.profile": profile(),
    "org.hypercerts.claim.activity": activity({ startDate: "2025-03-01T00:00:00.000Z" }),
  };
  const provider = (activityMs: number, opened = true): Pick<CertifiedProjectProvider, "openRepo"> => ({
    openRepo: async (repo) => {
      reads.push(`open ${repo}`);
      if (!opened) return { ok: false, code: "unavailable" };
      return { ok: true, value: { read: async (nsid: string, key: string) => {
        reads.push(`${nsid} ${key}`);
        if (nsid === "org.hypercerts.claim.activity") await new Promise((resolve) => setTimeout(resolve, activityMs));
        const value = stored[nsid];
        return value ? { ok: true as const, value: { cid, value } } : { ok: false as const, code: "not_found" as const };
      } } };
    },
  });
  const signal = new AbortController().signal;
  const full = await readProjectDetail(provider(0), { activityWaitMs: 500 })(uri, signal);
  assert.deepEqual(reads, [`open ${did}`, `org.hypercerts.collection ${rkey}`, "app.certified.actor.organization self",
    "app.certified.actor.profile self", "org.hypercerts.claim.activity 3m6bq4seedact"]);
  assert.deepEqual(full, { links: [], about: [{ kind: "paragraph", text: "Seeds for everyone." }],
    work: { summary: "We lend seeds.", startDate: "2025-03-01T00:00:00.000Z" }, founded: "2019-04-01T00:00:00.000Z" });
  const late = await readProjectDetail(provider(200), { activityWaitMs: 20 })(uri, signal);
  assert.deepEqual(late, { links: [], about: [{ kind: "paragraph", text: "Seeds for everyone." }], founded: "2019-04-01T00:00:00.000Z" });
  assert.deepEqual(await readProjectDetail(provider(0, false))(uri, signal), NO_PROJECT_DETAIL);
});
