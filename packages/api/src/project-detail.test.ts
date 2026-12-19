import assert from "node:assert/strict";
import test from "node:test";
import type { CertifiedProjectProvider } from "./certified-project-provider.ts";
import {
  NO_PROJECT_DETAIL, ownActivityKeys, pictureBlob, pictureType, projectDetail, projectPictureBlob, readProjectDetail, readProjectPicture,
  type ProjectRecords,
} from "./project-detail.ts";
import {
  IMAGE_MAX_BYTES, parseAboutBlocks, parseLanguages, parsePublicInitiativeWork, parsePublicInitiativeWorks, parsePublisherAbout,
} from "./public-initiative-contract.ts";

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
const activityKey = "3m6bq4seedact";
const records = (value: Partial<ProjectRecords>): ProjectRecords =>
  ({ publisher: did, collection: collection(), organization: null, profile: null, activities: [], ...value });
/** The project's first activity as its record, and what a page shows of it. */
const one = (value: Record<string, unknown> | null) => [{ key: activityKey, record: value }];
const firstWork = (value: Partial<ProjectRecords>) => projectDetail(records(value)).works?.[0];
const blobId = (letter: string) => "bafkrei" + letter.repeat(52);
const picture = (letter = "p", more: Record<string, unknown> = {}) => ({
  $type: "org.hypercerts.defs#smallImage",
  image: { $type: "blob", mimeType: "image/webp", ref: { $link: blobId(letter) }, size: 120_000, ...more },
});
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
  const same = projectDetail(records({ collection: collection({ shortDescription: "We lend seeds." }), activities: one(activity()) }));
  assert.equal(same.works, undefined, "a name and words the project already says add nothing");
  const work = firstWork({ activities: one(activity({
    title: "Saturday seed swaps", shortDescription: "Neighbours swap seeds every Saturday.",
    startDate: "2025-03-01T00:00:00+02:00", endDate: "2024-01-01T00:00:00Z",
  })) });
  assert.deepEqual(work, { title: "Saturday seed swaps", summary: "Neighbours swap seeds every Saturday.", startDate: "2025-02-28T22:00:00.000Z" },
    "an end before the start is left out");
  assert.deepEqual(parsePublicInitiativeWork(work), work);
  assert.deepEqual(firstWork({ activities: one(activity({ startDate: "2025-03-01T00:00:00Z", endDate: "2026-03-01T00:00:00Z" })) }),
    { summary: "We lend seeds.", startDate: "2025-03-01T00:00:00.000Z", endDate: "2026-03-01T00:00:00.000Z" });
  assert.equal(projectDetail(records({ activities: one({ ...activity({ startDate: "soon" }), $type: "app.example.other" }) })).works, undefined);
});

test("a project shows each of its own pieces of work, in its order, up to three", () => {
  const second = "3m6bq4seedtwo";
  const detail = projectDetail(records({ activities: [
    { key: activityKey, record: activity({ title: "Saturday seed swaps" }) },
    { key: "3m6bq4seedlate", record: null },
    { key: second, record: activity({ title: "School seed packs", shortDescription: "Packs for classrooms." }) },
    { key: "3m6bq4seedfour", record: activity({ title: "A fourth" }) },
  ] }));
  assert.deepEqual(detail.works, [
    { title: "Saturday seed swaps", summary: "We lend seeds." },
    { title: "School seed packs", summary: "Packs for classrooms." },
  ], "one that was not read is left out, and the fourth is never shown");
  assert.deepEqual(parsePublicInitiativeWorks(detail.works), detail.works);
});

test("the work's long description is kept where it says more than the summary or the project", () => {
  const long = leaflet(header("How a swap works"), text("Bring seed, take seed."), list({ content: text("Label every packet") }));
  const work = firstWork({ activities: one(activity({ title: "Saturday seed swaps", description: long })) });
  assert.deepEqual(work?.about, [
    { kind: "heading", text: "How a swap works" }, { kind: "paragraph", text: "Bring seed, take seed." }, { kind: "item", text: "Label every packet" },
  ]);
  assert.deepEqual(parsePublicInitiativeWork(work), work);
  // A placeholder, the summary again, or the project's own description add nothing.
  const inline = (value: string) => ({ $type: "org.hypercerts.defs#descriptionString", value });
  assert.equal(firstWork({ activities: one(activity({ description: inline("-") })) })?.about, undefined);
  assert.equal(firstWork({ activities: one(activity({ description: inline("We lend seeds.") })) })?.about, undefined);
  assert.equal(firstWork({
    collection: collection({ description: inline("Seeds for the whole valley.") }),
    activities: one(activity({ description: inline("Seeds for the whole valley.") })),
  })?.about, undefined);
  // A summary the long description opens with is said once, by the long description.
  assert.deepEqual(firstWork({ activities: one(activity({ description: inline("We lend seeds. Every Saturday at ten.") })) }),
    { about: [{ kind: "paragraph", text: "We lend seeds. Every Saturday at ten." }] });
});

test("contributors are named by their public profile or as the record wrote them, never by an account's DID", () => {
  const friend = "did:plc:friendaccountaaaaaaaaaaa", stranger = "did:plc:strangeraccountaaaaaaaaa";
  const by = (identity: unknown, more: Record<string, unknown> = {}) => ({ contributorIdentity: { identity }, ...more });
  const profiles = new Map([[friend, profile({ displayName: "Ana Souza" })]]);
  const named = (contributors: unknown[], more: Partial<ProjectRecords> = {}) =>
    firstWork({ profiles, profile: profile({ displayName: "Seed neighbours" }), activities: one(activity({ contributors })), ...more })?.contributors;
  assert.deepEqual(named([by(did), by(friend), by(stranger), by("river.example.org"), by("Field volunteers"),
    by(friend), by({ uri: "at://x" }), by("did:key:zUnknown")]),
  [{ name: "Seed neighbours" }, { name: "Ana Souza" }, { name: "river.example.org" }, { name: "Field volunteers" }],
  "an account with no profile read, a repeat, a reference and another kind of DID are left out");
  assert.equal(named([by(did)]), undefined, "the publisher alone is already named on the page");
  assert.deepEqual(named([by(did, { contributionDetails: { role: "Coordination" } })]), [{ name: "Seed neighbours", role: "Coordination" }]);
  assert.equal(named([by("DID:plc:friendaccountaaaaaaaaaaa"), by(`at://${friend}/app.certified.actor.profile/self`), by("https://example.org/ana")]), undefined,
    "an address for software is no name");
  assert.equal(named([by("Reach me at ana@example.org")]), undefined, "a contact detail is never a name");
  assert.equal(named(Array.from({ length: 12 }, (_, index) => by(`Volunteer ${index}`)))?.length, 8);
  assert.equal(named("everyone" as unknown as unknown[]), undefined);
});

test("rights are named only from the record the activity points to, at the version it names", () => {
  const rightsUri = "at://did:plc:rightsaccountaaaaaaaaaaa/org.hypercerts.claim.rights/3m6bq4rights1";
  const rights = { $type: "org.hypercerts.claim.rights", rightsName: "Public Display of Contributions", rightsType: "PUB-DISP" };
  const pointing = one(activity({ rights: { uri: rightsUri, cid } }));
  assert.equal(firstWork({ activities: pointing, rights: new Map([[rightsUri, rights]]) })?.rights, "Public Display of Contributions");
  assert.equal(firstWork({ activities: pointing })?.rights, undefined, "a record that was not read names nothing");
  assert.equal(firstWork({ activities: pointing, rights: new Map([[rightsUri, { ...rights, $type: "app.example.other" }]]) })?.rights, undefined);
  assert.equal(firstWork({ activities: one(activity({ rights: { uri: "https://example.org/licence", cid } })), rights: new Map([[rightsUri, rights]]) })?.rights, undefined);
});

test("a picture is one only as an image blob of a kind and size a page can show", () => {
  assert.equal(pictureBlob(picture()), blobId("p"));
  for (const [label, value] of [
    ["a web address", { $type: "org.hypercerts.defs#uri", uri: "https://example.org/banner.jpg" }],
    ["a vector image", picture("p", { mimeType: "image/svg+xml" })],
    ["one too large to pass on", picture("p", { size: IMAGE_MAX_BYTES + 1 })],
    ["one with no size", picture("p", { size: undefined })],
    ["a record's own identifier", picture("p", { ref: { $link: cid } })],
    ["no blob", { image: "x" }], ["nothing", undefined],
  ] as const) assert.equal(pictureBlob(value), null, label);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  assert.deepEqual([pictureType(jpeg), pictureType(png), pictureType(webp)], ["image/jpeg", "image/png", "image/webp"]);
  assert.equal(pictureType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(pictureType(new Uint8Array()), null);
});

test("a project's pictures are its banner and its own activities', and none once it is not public", () => {
  const withPictures = records({ collection: collection({ banner: picture("b") }), activities: one(activity({ image: picture("w") })) });
  const detail = projectDetail(withPictures);
  assert.equal(detail.banner, true);
  assert.equal(detail.works?.[0]?.image, `work/${activityKey}`);
  assert.deepEqual(parsePublicInitiativeWorks(detail.works), detail.works);
  assert.equal(projectPictureBlob(withPictures, "banner"), blobId("b"));
  assert.equal(projectPictureBlob(withPictures, `work/${activityKey}`), blobId("w"));
  assert.equal(projectPictureBlob(withPictures, "work/3m6bq4another"), null, "an activity the project does not hold");
  assert.equal(projectPictureBlob(withPictures, "avatar"), null);
  assert.equal(projectDetail(records({})).banner, undefined);
  assert.equal(detail.works?.[0]?.imageRepeats, undefined);
  // Real projects often use one photo for both. It is marked, so a page shows it once and a sheet still can.
  const repeated = projectDetail({ ...withPictures, activities: [
    { key: "a1", record: activity({ image: picture("b") }) }, { key: "a2", record: activity({ image: picture("w") }) }, { key: "a3", record: activity({ image: picture("w") }) },
  ] });
  assert.deepEqual(repeated.works?.map(({ image, imageRepeats }) => [image, imageRepeats]), [["work/a1", true], ["work/a2", undefined], ["work/a3", true]]);
  assert.deepEqual(parsePublicInitiativeWorks(repeated.works), repeated.works);
  const hidden = { ...withPictures, collection: collection({ banner: picture("b"), visibility: "unlisted" }) };
  assert.equal(projectPictureBlob(hidden, "banner"), null);
  assert.equal(projectPictureBlob({ ...withPictures, organization: organization({ visibility: "unlisted" }) }, "banner"), null);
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

test("the activities read are the collection's own, in its order, never another account's", () => {
  const item = (key: string, account = did) => ({ itemIdentifier: { uri: `at://${account}/org.hypercerts.claim.activity/${key}` } });
  assert.deepEqual(ownActivityKeys(collection(), did), [activityKey]);
  assert.deepEqual(ownActivityKeys(collection({ items: [item("a1"), item("x1", "did:plc:someoneelseaaaaaaaaaaaaa"), item("a1"), item("a2"), item("a3"), item("a4")] }), did),
    ["a1", "a2", "a3"], "each once, and three at most");
  assert.deepEqual(ownActivityKeys(collection({ items: "x" }), did), []);
});

type Stored = Record<string, Record<string, unknown>>;
/** A read boundary over synthetic repositories, which records what was asked of it. */
function boundary(repos: Record<string, Stored | null>, options: { slow?: Record<string, number>; failing?: string; blobs?: Record<string, Uint8Array<ArrayBuffer>> } = {}) {
  const reads: string[] = [];
  const provider: Pick<CertifiedProjectProvider, "openRepo"> = {
    openRepo: async (repo) => {
      reads.push(`open ${repo}`);
      const stored = repos[repo];
      if (!stored) return { ok: false, code: repo in repos ? "unavailable" : "unsupported" };
      return { ok: true, value: {
        read: async (nsid: string, key: string) => {
          reads.push(`${nsid} ${key}`);
          const wait = options.slow?.[nsid];
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          if (nsid === options.failing) return { ok: false as const, code: "unavailable" as const };
          const value = stored[`${nsid} ${key}`] ?? stored[nsid];
          return value ? { ok: true as const, value: { cid, value } } : { ok: false as const, code: "not_found" as const };
        },
        blob: async (id: string, max: number) => {
          reads.push(`blob ${id} ${max}`);
          const bytes = options.blobs?.[id];
          return bytes ? { ok: true as const, value: bytes } : { ok: false as const, code: "not_found" as const };
        },
      } };
    },
  };
  return { provider, reads };
}

test("the reader asks the project's own repository first, and a late activity costs only the work", async () => {
  const stored: Stored = {
    "org.hypercerts.collection": collection({ shortDescription: "Seeds for everyone." }),
    "app.certified.actor.organization": organization({ foundedDate: "2019-04-01T00:00:00.000Z" }),
    "app.certified.actor.profile": profile(),
    "org.hypercerts.claim.activity": activity({ startDate: "2025-03-01T00:00:00.000Z" }),
  };
  const signal = new AbortController().signal;
  const quick = boundary({ [did]: stored });
  const full = await readProjectDetail(quick.provider, { activityWaitMs: 500 })(uri, signal);
  assert.deepEqual(quick.reads, [`open ${did}`, "app.certified.actor.profile self", `org.hypercerts.collection ${rkey}`,
    "app.certified.actor.organization self", `org.hypercerts.claim.activity ${activityKey}`]);
  assert.deepEqual(full, { links: [], about: [{ kind: "paragraph", text: "Seeds for everyone." }],
    works: [{ summary: "We lend seeds.", startDate: "2025-03-01T00:00:00.000Z" }], founded: "2019-04-01T00:00:00.000Z" });
  const slow = boundary({ [did]: stored }, { slow: { "org.hypercerts.claim.activity": 200 } });
  const late = await readProjectDetail(slow.provider, { activityWaitMs: 20 })(uri, signal);
  assert.deepEqual(late, { links: [], about: [{ kind: "paragraph", text: "Seeds for everyone." }], founded: "2019-04-01T00:00:00.000Z" });
  assert.deepEqual(await readProjectDetail(boundary({ [did]: null }).provider)(uri, signal), NO_PROJECT_DETAIL);
  // A late profile costs only what the profile says.
  const named = { ...stored, "app.certified.actor.profile": profile({ website: "https://seeds.example.org/" }) };
  const slowProfile = boundary({ [did]: named }, { slow: { "app.certified.actor.profile": 200 } });
  assert.deepEqual(await readProjectDetail(slowProfile.provider, { activityWaitMs: 40 })(uri, signal), full);
});

test("an organization that could not be read is not known to be public, so neither its text nor its pictures show", async () => {
  const stored: Stored = {
    "org.hypercerts.collection": collection({ shortDescription: "Seeds for everyone.", banner: picture("b") }),
    "app.certified.actor.organization": organization({ visibility: "unlisted" }),
  };
  const signal = new AbortController().signal;
  const { provider, reads } = boundary({ [did]: stored }, { failing: "app.certified.actor.organization" });
  assert.deepEqual(await readProjectDetail(provider)(uri, signal), NO_PROJECT_DETAIL);
  assert.equal(await readProjectPicture(provider)(uri, "banner", signal), null);
  assert.ok(!reads.some((entry) => entry.startsWith("blob")));
});

test("no text a record can hold takes the reader long", () => {
  const block = { $type: "pub.leaflet.blocks.text" };
  const inline = (value: string) => ({ $type: "org.hypercerts.defs#descriptionString", value });
  for (const [label, description] of [
    ["one long word", inline("a".repeat(50_000))],
    ["many long words", leaflet(...Array.from({ length: 25 }, () => ({ ...block, plaintext: "a".repeat(20_000) })))],
    ["a bullet of spaces", inline(`- ${" ".repeat(24_000)}${"b".repeat(24_000)}\u2028`)],
    ["a run of separators", inline("1" + "(".repeat(49_000))],
    // Just short enough to be read, so the patterns themselves do the work.
    ["sentences at the limit", inline(Array.from({ length: 16 }, () => `A${"a".repeat(2_980)}.`).join(" "))],
    ["separators at the limit", inline(Array.from({ length: 16 }, () => `A 1${"(".repeat(2_980)}.`).join(" "))],
    ["many short dates", inline("2019 - ".repeat(7_000))],
    ["an address that never ends", inline(`a@${"b.".repeat(24_000)}`)],
    ["blank lines", inline("\n ".repeat(25_000))],
  ] as const) {
    const started = performance.now();
    projectDetail(records({ collection: collection({ description }), activities: one(activity({ description })) }));
    const took = performance.now() - started;
    // Each took seconds when a pattern could go back over its input; the limit leaves room for a slow machine.
    assert.ok(took < 1_000, `${label} took ${Math.round(took)} ms`);
  }
});

test("a placeholder with no words, such as a dash, is never shown", () => {
  const inline = (value: string) => ({ $type: "org.hypercerts.defs#descriptionString", value });
  assert.equal(projectDetail(records({ collection: collection({ shortDescription: "-", description: inline("…") }) })).about, undefined);
  assert.deepEqual(projectDetail(records({ collection: collection({ shortDescription: "Seeds for everyone.", description: leaflet(text("-"), header("—"), text("🌱")) }) })).about,
    [{ kind: "paragraph", text: "Seeds for everyone." }, { kind: "paragraph", text: "🌱" }]);
});

test("a contact detail is left out however it is written, and a date is not mistaken for one", () => {
  const shows = (value: string) =>
    projectDetail(records({ collection: collection({ description: { $type: "org.hypercerts.defs#descriptionString", value } }) })).about?.[0]?.text;
  for (const hidden of ["Write to jane\u200b@example.org today.", "Write to jane@exam\u2060ple.org.", "Call 6123 4567.", "Call +44 20 7946 0958.",
    "Call +49 2019-2020 55 now.", "Call 030 2019-2020.", `Write to ${"j".repeat(80)}@example.org.`]) assert.equal(shows(hidden), undefined, hidden);
  for (const kept of ["Planted from 01.03.2025 - 30.06.2026 by us.", "We ran 2019 - 2020 - 2021 sessions.", "Open 2025-03-01/2026-06-30.", "Since 2019 we have planted 12,000 trees."])
    assert.equal(shows(kept), kept);
});

test("the reader follows an activity's rights and contributors, and leaves out what is late, changed or out of reach", async () => {
  const friend = "did:plc:friendaccountaaaaaaaaaaa", elsewhere = "did:plc:elsewhereaccountaaaaaaaa", rightsDid = "did:plc:rightsaccountaaaaaaaaaaa";
  const rightsUri = `at://${rightsDid}/org.hypercerts.claim.rights/3m6bq4rights1`;
  const stored: Stored = {
    "org.hypercerts.collection": collection(),
    "app.certified.actor.profile": profile({ displayName: "Seed neighbours" }),
    "org.hypercerts.claim.activity": activity({
      title: "Saturday seed swaps", rights: { uri: rightsUri, cid },
      contributors: [did, friend, elsewhere].map((identity) => ({ contributorIdentity: { identity } })),
    }),
  };
  const others = {
    [friend]: { "app.certified.actor.profile": profile({ displayName: "Ana Souza" }) },
    [rightsDid]: { "org.hypercerts.claim.rights": { $type: "org.hypercerts.claim.rights", rightsName: "Public Display of Contributions" } },
  };
  const signal = new AbortController().signal;
  const all = boundary({ [did]: stored, ...others });
  const detail = await readProjectDetail(all.provider, { activityWaitMs: 500, referenceWaitMs: 800 })(uri, signal) as { works: unknown[] };
  assert.deepEqual(detail.works, [{
    title: "Saturday seed swaps", summary: "We lend seeds.",
    contributors: [{ name: "Seed neighbours" }, { name: "Ana Souza" }], rights: "Public Display of Contributions",
  }], "an account on a server the boundary does not read is left out");
  assert.ok(all.reads.includes(`open ${elsewhere}`) && !all.reads.includes(`open ${did}`, 1), "the publisher's repository is opened once");
  // A rights record at another version than the activity names is not the one it points to.
  const changed = boundary({ [did]: { ...stored, "org.hypercerts.claim.activity": { ...stored["org.hypercerts.claim.activity"], rights: { uri: rightsUri, cid: "bafyrei" + "m".repeat(52) } } }, ...others });
  const moved = await readProjectDetail(changed.provider, { activityWaitMs: 500, referenceWaitMs: 800 })(uri, signal) as { works: { rights?: string }[] };
  assert.equal(moved.works[0]?.rights, undefined);
  // What an activity points to waits less than the page does: late, it costs only itself.
  const slow = boundary({ [did]: stored, ...others }, { slow: { "org.hypercerts.claim.rights": 200, "app.certified.actor.profile": 0 } });
  const late = await readProjectDetail(slow.provider, { activityWaitMs: 500, referenceWaitMs: 60 })(uri, signal) as { works: Record<string, unknown>[] };
  assert.equal(late.works[0]?.rights, undefined);
  assert.equal(late.works[0]?.title, "Saturday seed swaps");
});

test("a picture is read only as the project's own record names it, and only as a real picture", async () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 9]);
  const stored: Stored = {
    "org.hypercerts.collection": collection({ banner: picture("b") }),
    "org.hypercerts.claim.activity": activity({ image: picture("w") }),
  };
  const signal = new AbortController().signal;
  const blobs = { [blobId("b")]: webp, [blobId("w")]: new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]) };
  const shown = boundary({ [did]: stored }, { blobs });
  const read = readProjectPicture(shown.provider);
  assert.deepEqual(await read(uri, "banner", signal), { bytes: webp, type: "image/webp" });
  assert.deepEqual(shown.reads, [`open ${did}`, `org.hypercerts.collection ${rkey}`, "app.certified.actor.organization self",
    `blob ${blobId("b")} ${IMAGE_MAX_BYTES}`], "only the blob the record names is asked for, within the size limit");
  assert.equal(await read(uri, `work/${activityKey}`, signal), null, "bytes that are not a picture are never passed on");
  shown.reads.length = 0;
  assert.equal(await read(uri, "work/3m6bq4another", signal), null);
  assert.ok(!shown.reads.some((entry) => entry.startsWith("org.hypercerts.claim.activity") || entry.startsWith("blob")),
    "an activity the collection does not list is never read");
  const hidden = boundary({ [did]: { ...stored, "app.certified.actor.organization": organization({ visibility: "unlisted" }) } }, { blobs });
  assert.equal(await readProjectPicture(hidden.provider)(uri, "banner", signal), null);
  assert.ok(!hidden.reads.some((entry) => entry.startsWith("blob")));
  assert.equal(await readProjectPicture(boundary({ [did]: null }).provider)(uri, "banner", signal), null);
});
