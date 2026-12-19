/**
 * Development only, with WEAVE_ACCOUNT_FIXTURE=1: the public list of initiatives and one public initiative's
 * answer, over the fixture's own project and the needs and offers published to it in this dev server's memory
 * (matching-fixture.ts). The real handlers answer, so their checks run on what the fixture gives them. Nothing
 * is read from Certified or a database, and no account is needed: a signed-out browser sees what anyone would.
 */
import { crc32, deflateSync } from "node:zlib";
import { createPublicInitiative } from "../../api/src/public-initiative.ts";
import { createPublicProjects } from "../../api/src/public-projects-http.ts";
import { FIXTURE_PUBLIC_PROJECT_URI, fixtureListedProjects, fixturePublicListings } from "./matching-fixture.ts";

const [, , repo, , rkey] = FIXTURE_PUBLIC_PROJECT_URI.split("/");
const facts = { organizationTypes: ["community-group"], workScopes: ["food-systems", "education"] };
const sourceUrl = (uri: string) => {
  const [, , did, collection, key] = uri.split("/");
  return `https://api.hypercerts.dev/xrpc/com.atproto.repo.getRecord?repo=${did}&collection=${collection}&rkey=${key}`;
};
/** A project made from a draft, once the public list has picked it up (`/__fixture`, refresh-public-list). */
const created = () => fixtureListedProjects().map((item) => ({
  uri: item.uri, name: item.title, passages: item.description ? [item.description] : [], sharedAt: item.createdAt,
  checkedAt: new Date().toISOString(), sourceUrl: sourceUrl(item.uri),
  ...(item.place ? { place: item.place.name } : {}),
  organizationTypes: [], workScopes: [],
}));
const project = () => ({
  uri: FIXTURE_PUBLIC_PROJECT_URI,
  name: "Garden commons (fixture)",
  passages: [
    "A fictional community garden run by neighbours.",
    "We need watershed mapping training for our volunteers. We offer seedlings to local schools.",
  ],
  sharedAt: "2026-11-01T00:00:00.000Z",
  checkedAt: new Date().toISOString(),
  sourceUrl: `https://api.hypercerts.dev/xrpc/com.atproto.repo.getRecord?repo=${repo}&collection=org.hypercerts.collection&rkey=${rkey}`,
  publisher: "Garden neighbours (fixture)",
  place: "Upper valley (fixture)",
});

/**
 * What the garden has published (DL-162), one of each shape a listing takes: short, as long as a title can be,
 * longer than one with all of it in the description, one with the rest of it there, and one with many kinds.
 */
const gardenListings = () => ([
  ["need", "Watershed mapping training for our volunteers", null, ["intellectual", "experiential"]],
  ["need", "Native mangrove and reed seedlings for two hectares of riverbank, grown from local seed and ready to plant out before the March rains begin",
    "Native mangrove and reed seedlings for two hectares of riverbank, grown from local seed and ready to plant out before the March rains begin, with someone to show us how to plant them.", ["living"]],
  ["need", "A shipping container or a dry room near the river where we can keep tools, pumps and seed trays safe between the Saturday work days we run",
    "through the wet season.", ["material", "social", "financial", "cultural"]],
  ["offer", "Seedlings for local schools", null, ["living"]],
  ["offer", "A covered yard with tables, water and a kitchen that other groups in the valley can use for workshops, meetings and shared meals on weekdays", null, ["material", "social"]],
] as const).map(([kind, title, description, capitalForms], index) => {
  const uri = `${FIXTURE_PUBLIC_PROJECT_URI.split("/org.")[0]}/com.regencommons.weave.supportListing/3mgardenlist${"abcde"[index]}`;
  // Listed a day apart, newest first, so they keep this order.
  const at = `2026-11-${12 - index}T00:00:00.000Z`.replace(/-(\d)T/u, "-0$1T");
  return { kind, uri, cid: `b${"g".repeat(58)}`, record: {
    $type: "com.regencommons.weave.supportListing", projectUri: FIXTURE_PUBLIC_PROJECT_URI, kind, title,
    ...(description ? { description } : {}), capitalForms: [...capitalForms], status: "open",
    createdAt: at, updatedAt: at,
  } };
});

export const publicProjectsFixture = createPublicProjects({
  // A fresh copy for every request, so the dev server never holds a list across fixture changes.
  reader: async () => ({
    load: async () => ({
      cards: [{ ...project(), ...facts }, ...created()].map((card) => ({ ...card, text: card.passages.join(" ") })),
      checkpoint: { completedAt: new Date().toISOString(), offset: 0 },
    }),
    close: async () => {},
  }),
}).handler;

export const publicInitiativeFixture = createPublicInitiative({
  reader: async () => ({
    load: async (uri) => {
      const found = uri === FIXTURE_PUBLIC_PROJECT_URI ? { ...project(), ...facts } : created().find((item) => item.uri === uri);
      return found
        ? { project: found, listings: [
          ...fixturePublicListings(uri).map((listing) => ({ kind: listing.record.kind, uri: listing.uri, cid: listing.cid, record: listing.record })),
          ...(uri === FIXTURE_PUBLIC_PROJECT_URI ? gardenListings() : []),
        ] }
        : null;
    },
    close: async () => {},
  }),
  // The garden's full detail as its records would give it (DL-159): its words with a heading and a list, the
  // activity's name and dates, the publisher's words and founding, and its links, one labelled and one with only
  // an address. Only the garden's repository has these records; a project made from a draft has none, so its page
  // shows what the list holds.
  detail: () => async (uri) => !uri.startsWith(`at://${repo}/`) ? { links: [] } : {
    links: [
      { label: "Garden commons website (fixture)", url: "https://garden.example.org/" },
      { label: "garden.example.org", url: "https://garden.example.org/volunteer" },
    ],
    about: [
      { kind: "paragraph", text: "A fictional community garden run by neighbours on a former car park." },
      { kind: "heading", text: "What we do" },
      { kind: "paragraph", text: "Thirty households tend raised beds, a seed library and a small orchard. Harvests go to the families who grow them and to the school kitchen next door." },
      { kind: "item", text: "Saturday sessions where anyone can learn to sow, prune and compost" },
      { kind: "item", text: "A seed library that lends and swaps local varieties" },
      { kind: "heading", text: "How it started" },
      { kind: "paragraph", text: "In 2019 a handful of neighbours asked the council for the empty lot. The first beds were built from pallets." },
      { kind: "heading", text: "What comes next" },
      { kind: "paragraph", text: "We need watershed mapping training for our volunteers, so we can see where rain runs off the site and plant a swale to keep it. We offer seedlings to local schools." },
    ],
    languages: ["en"],
    banner: true,
    works: [
      {
        title: "Saturday growing sessions (fixture)", summary: "Open sessions where neighbours learn to sow, prune and compost.",
        about: [
          { kind: "heading", text: "How a session runs" },
          { kind: "paragraph", text: "We meet at ten, share out the jobs for the morning and finish with soup from the beds. Tools and gloves are on site." },
          { kind: "item", text: "First Saturday: sowing and the seed library" },
          { kind: "item", text: "Third Saturday: compost and repairs" },
        ],
        startDate: "2025-03-01T00:00:00.000Z",
        contributors: [{ name: "Garden neighbours (fixture)" }, { name: "Ana Souza (fixture)", role: "Coordination" }, { name: "Field volunteers (fixture)" }],
        rights: "Public Display of Contributions",
        image: "work/3mfixturework1",
      },
      {
        title: "Seed library (fixture)", summary: "A cupboard of local varieties that neighbours borrow in spring and return after harvest.",
        startDate: "2025-09-01T00:00:00.000Z", endDate: "2026-06-30T00:00:00.000Z",
        // The banner again, as real projects often have it: its page shows it once, and its row in a sheet shows it.
        image: "work/3mfixturework2", imageRepeats: true,
      },
    ],
    publisherAbout: ["Garden neighbours is a fictional residents' association that looks after shared green space on one street."],
    founded: "2019-04-01T00:00:00.000Z",
  },
  // The garden's pictures (DL-161): drawn here, not photographs, so the fixture holds nobody's image.
  picture: () => async (uri, slot) => !uri.startsWith(`at://${repo}/`) ? null
    : slot === "banner" || slot === "work/3mfixturework2" ? { bytes: drawnPicture([46, 92, 62], [196, 214, 150]), type: "image/png" }
      : slot === "work/3mfixturework1" ? { bytes: drawnPicture([160, 108, 62], [236, 214, 170]), type: "image/png" } : null,
});

type Colour = readonly [number, number, number];
/** A small PNG that fades from one colour to another, standing in for a project's picture. */
function drawnPicture(from: Colour, to: Colour, width = 96, height = 54): Uint8Array<ArrayBuffer> {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const start = y * (1 + width * 3);
    for (let x = 0; x < width; x++) {
      const mix = (x / (width - 1)) * 0.7 + (y / (height - 1)) * 0.3;
      for (let channel = 0; channel < 3; channel++)
        rows[start + 1 + x * 3 + channel] = Math.round(from[channel]! + (to[channel]! - from[channel]!) * mix);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4), sum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
  return new Uint8Array(png);
}
