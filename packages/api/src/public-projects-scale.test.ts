import assert from "node:assert/strict";
import test from "node:test";
import {
  parsePublicProjectPage, PUBLIC_PROJECT_PAGE_MAX, PUBLIC_PROJECT_PAGE_SIZE,
  type PublicProjectPage,
} from "./public-projects-contract.ts";
import { createPublicProjectsHandler } from "./public-projects-http.ts";
import type { PublicProjectReader, PublicProjectSnapshot } from "./public-projects-store.ts";
import { projectUri } from "./test-data/public-projects.ts";

const SCALES = [500, 2_000] as const;
const CLOCK = Date.parse("2026-11-15T06:00:00Z");
const CHECKED_AT = "2026-11-15T04:01:00.000000Z";
const BASE_SHARED_AT_MS = Date.parse("2025-06-01T00:00:00Z");

// Generous per-request CPU budgets (user + system time via process.cpuUsage) so the test
// catches gross scaling regressions while passing comfortably on a busy CI runner.
// The first page builds and sorts the cached in-memory snapshot; follow-up search, filter,
// oldest-sort and cursor-walk requests reuse that copy. `sort=name` currently re-sorts every
// matched card with Intl.Collator per request, so it carries extra headroom at 2,000 initiatives.
const FIRST_PAGE_CPU_MS = 250;
const WARM_REQUEST_CPU_MS = 50;
const NAME_SORT_CPU_MS = 200;

const NAME_PREFIXES = [
  "Acequia watershed collective",
  "Alder creek restoration",
  "Boreal peatland guardians",
  "Coastal mangrove nursery",
  "Delta basin circle",
  "École verte soil commons",
  "“Forest Friends” stewardship",
  "Grassland pollinator corridor",
  "Highland seed sanctuary",
  "Kelp meadow monitoring",
  "Lagoon riparian alliance",
  "Montane agroforestry hub",
  "Native prairie trust",
  "Orchard biodiversity lab",
  "Riverbend agroecology guild",
  "Savanna water keepers",
] as const;

const PUBLISHERS = [
  null,
  "Lagoa Seed Library",
  "Riverkeepers Cooperative",
  "Highland Commons Trust",
  "Bioregional Field Station",
  "Estuary Stewardship Network",
  "Canopy Watershed Alliance",
] as const;

const PLACES = [
  "São Paulo, Brazil",
  "Awka, Nigeria",
  "Bogotá, Colombia",
  "Oaxaca, Mexico",
  null,
] as const;

const PASSAGE_PAIRS: readonly [string, string][] = [
  [
    "Local stewards restore seasonal wetlands and monitor amphibian habitat along the lower basin.",
    "Community volunteers sample water clarity every month and publish open watershed records.",
  ],
  [
    "Farmers and botanists maintain a regional library of heirloom grains adapted to dry summers.",
    "Workshops share composting methods, contour earthworks, and shelterbelt planting guides.",
  ],
  [
    "Neighbourhood crews plant native shade trees and build bioswales along urban stormwater channels.",
    "Annual biodiversity surveys track returning pollinators, songbirds, and understory flora.",
  ],
];

const ORG_DESCRIPTIONS = [
  "A bioregional stewardship group coordinating long-term ecological restoration and open monitoring data.",
  "Member-governed watershed cooperative funding local field teams, seed banks, and civic science.",
  "Community alliance connecting land stewards, municipal planners, and rural schools across the valley.",
  "Independent field collective documenting soil carbon, riparian recovery, and native species reintroduction.",
] as const;

const ORGANIZATION_TYPE_SETS: readonly (readonly string[])[] = [
  ["nonprofit"],
  ["community-group", "nonprofit"],
  ["cooperative"],
  ["research-institute", "other"],
  [],
];

const WORK_SCOPE_SETS: readonly (readonly string[])[] = [
  ["restoration", "water-stewardship"],
  ["biodiversity-monitoring", "agroecology"],
  ["restoration", "soil-health"],
  ["seed-saving", "agroecology"],
  ["urban-forestry", "watershed-mapping"],
  [],
];

const nameOrder = new Intl.Collator("en", { sensitivity: "base", numeric: true, ignorePunctuation: true });
const url = (search: string) => new URL(`https://weave.example/api/public-projects${search}`);
const isoMicros = (ms: number) => new Date(ms).toISOString().replace("Z", "000Z");

function pick<T>(items: readonly T[], index: number): T {
  const value = items[index % items.length];
  if (value === undefined) throw Error("empty_fixture_pool");
  return value;
}

function syntheticSnapshot(count: number): PublicProjectSnapshot {
  const cards: PublicProjectSnapshot["cards"] = [];
  for (let i = 0; i < count; i++) {
    const uri = projectUri(i + 1);
    const prefix = pick(NAME_PREFIXES, i * 7);
    const publisher = pick(PUBLISHERS, i);
    const place = pick(PLACES, i);
    const passages = [...pick(PASSAGE_PAIRS, i)];
    const organizationDescription = pick(ORG_DESCRIPTIONS, i);
    // Spread share dates out of order with pairs sharing a timestamp so prepare() sorts
    // genuinely and cursor pagination exercises tie-breaking by address.
    const slot = Math.floor(((i * 37) % count) / 2);
    cards.push({
      uri,
      name: `${prefix} ${Math.floor(i / NAME_PREFIXES.length) + 1}`,
      passages,
      sharedAt: isoMicros(BASE_SHARED_AT_MS + slot * 3_600_000),
      checkedAt: CHECKED_AT,
      sourceUrl: `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?uri=${encodeURIComponent(uri)}`,
      ...(publisher === null ? {} : { publisher }),
      ...(place === null ? {} : { place }),
      organizationTypes: [...pick(ORGANIZATION_TYPE_SETS, i)],
      workScopes: [...pick(WORK_SCOPE_SETS, i)],
      text: `${passages.join(" ")} ${organizationDescription}`,
    });
  }
  return { cards, checkpoint: { completedAt: CHECKED_AT, offset: 0 } };
}

async function measureRequest(
  handler: (request: Request) => Promise<Response>,
  search: string,
): Promise<{ page: PublicProjectPage; cpuMs: number }> {
  const request = new Request(url(search));
  const before = process.cpuUsage();
  const response = await handler(request);
  const delta = process.cpuUsage(before);
  const cpuMs = (delta.user + delta.system) / 1000;
  assert.equal(response.status, 200, `expected 200 for ${search || "(default)"}`);
  const page = parsePublicProjectPage(await response.json());
  assert.ok(
    page.projects.length <= PUBLIC_PROJECT_PAGE_MAX,
    `${search || "(default)"} returned ${page.projects.length} cards (max ${PUBLIC_PROJECT_PAGE_MAX})`,
  );
  return { page, cpuMs };
}

for (const count of SCALES) {
  test(`public projects list serves ${count.toLocaleString("en-US")} initiatives within CPU budgets`, async () => {
    const snapshot = syntheticSnapshot(count);
    let loads = 0;
    const reader: PublicProjectReader = {
      load: async () => { loads++; return snapshot; },
      close: async () => undefined,
    };
    const handler = createPublicProjectsHandler({ reader: async () => reader, now: () => CLOCK });

    // 1. First page (cold snapshot prepare + initial page).
    const first = await measureRequest(handler, "");
    assert.equal(first.page.index.status, "bounded");
    assert.equal(first.page.index.total, count);
    assert.equal(first.page.projects.length, PUBLIC_PROJECT_PAGE_SIZE);
    assert.notEqual(first.page.next, null);
    assert.ok(
      first.cpuMs <= FIRST_PAGE_CPU_MS,
      `first page at ${count} initiatives used ${first.cpuMs.toFixed(1)} ms CPU (limit ${FIRST_PAGE_CPU_MS} ms)`,
    );

    // 2. Two-word accent-insensitive search.
    const expectedSearchTotal = snapshot.cards.filter(
      (card) => card.place === "São Paulo, Brazil" && card.text.includes("wetlands"),
    ).length;
    assert.ok(expectedSearchTotal > PUBLIC_PROJECT_PAGE_MAX && expectedSearchTotal < count);
    const searched = await measureRequest(handler, "?q=sao%20wetlands&limit=24");
    assert.equal(searched.page.index.total, expectedSearchTotal);
    assert.equal(searched.page.projects.length, PUBLIC_PROJECT_PAGE_MAX);
    assert.notEqual(searched.page.next, null);
    for (const project of searched.page.projects) {
      assert.equal(project.place, "São Paulo, Brazil");
      assert.ok(project.passages.join(" ").toLowerCase().includes("wetlands"));
    }
    assert.ok(
      searched.cpuMs <= WARM_REQUEST_CPU_MS,
      `two-word search at ${count} initiatives used ${searched.cpuMs.toFixed(1)} ms CPU (limit ${WARM_REQUEST_CPU_MS} ms)`,
    );

    // 3. Combined organization-type and work-scope filter.
    const expectedFilterUris = new Set(
      snapshot.cards
        .filter((card) => card.organizationTypes.includes("nonprofit") && card.workScopes.includes("restoration"))
        .map((card) => card.uri),
    );
    assert.ok(expectedFilterUris.size > PUBLIC_PROJECT_PAGE_MAX && expectedFilterUris.size < count);
    const filtered = await measureRequest(handler, "?organizationType=nonprofit&workScope=restoration&limit=24");
    assert.equal(filtered.page.index.total, expectedFilterUris.size);
    assert.equal(filtered.page.projects.length, PUBLIC_PROJECT_PAGE_MAX);
    assert.notEqual(filtered.page.next, null);
    for (const project of filtered.page.projects) {
      assert.ok(expectedFilterUris.has(project.uri), `unexpected card ${project.uri} for filter`);
    }
    assert.ok(
      filtered.cpuMs <= WARM_REQUEST_CPU_MS,
      `filter at ${count} initiatives used ${filtered.cpuMs.toFixed(1)} ms CPU (limit ${WARM_REQUEST_CPU_MS} ms)`,
    );

    // 4. Non-default sorts: oldest first and name A to Z.
    const oldest = await measureRequest(handler, "?sort=oldest&limit=24");
    assert.equal(oldest.page.index.total, count);
    assert.equal(oldest.page.projects.length, PUBLIC_PROJECT_PAGE_MAX);
    assert.notEqual(oldest.page.next, null);
    for (let index = 1; index < oldest.page.projects.length; index++) {
      const previous = oldest.page.projects[index - 1];
      const current = oldest.page.projects[index];
      if (!previous || !current) throw Error(`missing card at index ${index}`);
      assert.ok(
        previous.sharedAt < current.sharedAt || (previous.sharedAt === current.sharedAt && previous.uri < current.uri),
        `oldest sort out of order at index ${index}`,
      );
    }
    assert.ok(
      oldest.cpuMs <= WARM_REQUEST_CPU_MS,
      `oldest sort at ${count} initiatives used ${oldest.cpuMs.toFixed(1)} ms CPU (limit ${WARM_REQUEST_CPU_MS} ms)`,
    );

    const byName = await measureRequest(handler, "?sort=name&limit=24");
    assert.equal(byName.page.index.total, count);
    assert.equal(byName.page.projects.length, PUBLIC_PROJECT_PAGE_MAX);
    assert.notEqual(byName.page.next, null);
    for (let index = 1; index < byName.page.projects.length; index++) {
      const previous = byName.page.projects[index - 1];
      const current = byName.page.projects[index];
      if (!previous || !current) throw Error(`missing card at index ${index}`);
      const order = nameOrder.compare(previous.name, current.name);
      assert.ok(order < 0 || (order === 0 && previous.uri < current.uri), `name sort out of order at index ${index}`);
    }
    assert.ok(
      byName.cpuMs <= NAME_SORT_CPU_MS,
      `name sort at ${count} initiatives used ${byName.cpuMs.toFixed(1)} ms CPU (limit ${NAME_SORT_CPU_MS} ms)`,
    );

    // 5. Full cursor walk across every initiative at the maximum page size.
    const expectedUris = new Set(snapshot.cards.map((card) => card.uri));
    const seen = new Set<string>();
    const walked: string[] = [];
    const expectedPages = Math.ceil(count / PUBLIC_PROJECT_PAGE_MAX);
    let cursor: string | null = null;
    let pages = 0;

    while (true) {
      pages++;
      assert.ok(pages <= expectedPages, `cursor walk exceeded ${expectedPages} pages at ${count} initiatives`);
      const search = cursor === null
        ? `?limit=${PUBLIC_PROJECT_PAGE_MAX}`
        : `?limit=${PUBLIC_PROJECT_PAGE_MAX}&cursor=${cursor}`;
      const { page, cpuMs } = await measureRequest(handler, search);
      assert.equal(page.index.total, count);
      assert.ok(page.projects.length > 0, `cursor walk page ${pages} returned no cards`);
      assert.ok(
        cpuMs <= WARM_REQUEST_CPU_MS,
        `cursor walk page ${pages} at ${count} initiatives used ${cpuMs.toFixed(1)} ms CPU (limit ${WARM_REQUEST_CPU_MS} ms)`,
      );
      for (const project of page.projects) {
        assert.equal(seen.has(project.uri), false, `duplicate card ${project.uri} on cursor walk page ${pages}`);
        assert.ok(expectedUris.has(project.uri), `unknown card ${project.uri} on cursor walk page ${pages}`);
        seen.add(project.uri);
        walked.push(project.uri);
      }
      cursor = page.next;
      if (cursor === null) break;
    }

    assert.equal(pages, expectedPages);
    assert.equal(seen.size, count);
    assert.notEqual(walked[0], undefined);
    assert.equal(walked[0], first.page.projects[0]?.uri);
    assert.notEqual(walked.at(-1), undefined);
    assert.equal(walked.at(-1), oldest.page.projects[0]?.uri);
    assert.equal(loads, 1, "all requests within the minute should reuse one snapshot load");
  });
}
