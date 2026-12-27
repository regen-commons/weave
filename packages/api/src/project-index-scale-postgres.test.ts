// Seeded PostgreSQL scale measurement for the public project index at 500 and 2,000 initiatives
// (5 passages each). Times and prints EXPLAIN (ANALYZE, BUFFERS) for the public list read and
// private.weave_public_project_shortlist.
//
// Set WEAVE_INDEX_SCALE_DATABASE_URL to run against a dedicated, disposable local database:
//   WEAVE_INDEX_SCALE_DATABASE_URL=postgres://postgres@127.0.0.1:5432/weave_index_scale \
//     node --test packages/api/src/project-index-scale-postgres.test.ts
//
// WEAVE_INDEX_SCALE_DATABASE_URL must use postgres:// or postgresql://, point at a loopback host
// (127.0.0.1, localhost or [::1]), target the dedicated /weave_index_scale database, and carry no
// query parameters or hash; anything else is refused. Setup drops and recreates the private and
// extensions schemas in that database. When unset, the database measurements skip so CI never
// requires a PostgreSQL instance.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { parseProjectEvidence } from "./matching-contract.ts";
import { expandPartnerText } from "./partner-concepts.ts";
import { partnerLexicalText } from "./partner-matcher.ts";
import { shownProject } from "./project-index-db.ts";
import { parseProjectUri, PROJECT_EXTRACTION_VERSION, sha256 } from "./project-index-source.ts";
import { isOrganizationType, isProjectLabel, isWorkScope } from "./public-projects-contract.ts";
import { connectPublicProjectReader, type PublicProjectReader } from "./public-projects-store.ts";
import { projectCid, projectUri } from "./test-data/public-projects.ts";

const SCALE_DATABASE_PATH = "/weave_index_scale";
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);
const SCALE_COUNTS = [500, 2_000] as const;
const PASSAGES_PER_PROJECT = 5;
const SOURCE_BATCH_SIZE = 500;
const EVIDENCE_BATCH_SIZE = 1_000;
const SHORTLIST_QUERY = "wetland restoration mapmaking";
const SHORTLIST_LIMIT = 80;
const CANDIDATE_FILES = [
  "../../../supabase/candidates/weave-project-index.sql",
  "../../../supabase/candidates/weave-project-index-card-facts.sql",
  "../../../supabase/candidates/weave-project-index-work-scope.sql",
  "../../../supabase/candidates/weave-project-index-organization-description.sql",
] as const;

type Topic = {
  title: string;
  workScopes: readonly string[];
  lead: string;
  method: string;
  outcome: string;
};

// Synthetic domain topics covering distinct ecological and civic work so shortlist queries
// exercise selective GIN lookups, concept expansion and per-project ranking.
const TOPICS: readonly Topic[] = [
  {
    title: "Wetland stewardship",
    workScopes: ["restoration", "water-stewardship"],
    lead: "We practice wetland restoration along degraded estuary flats with volunteer monitoring teams",
    method: "Our crews run monthly water quality testing and marsh sediment surveys across tidal channels",
    outcome: "Replanted sedge banks filter stormwater runoff and shelter migratory birds each autumn",
  },
  {
    title: "Bioregional atlas",
    workScopes: ["community-mapping", "biodiversity-monitoring"],
    lead: "We coordinate community cartography and open watershed boundary surveys with local stewards",
    method: "Field mappers record trail conditions and spring headwaters into shared terrain notebooks",
    outcome: "Published watershed maps guide municipal zoning and neighbourhood conservation priorities",
  },
  {
    title: "Seed commons",
    workScopes: ["seed-saving", "agroecology"],
    lead: "We steward regional seed saving networks for drought-tolerant heirloom grain varieties",
    method: "Growers clean, dry and catalogue adapted vegetable seeds after every autumn harvest",
    outcome: "Smallholder farms borrow regional seed stocks in spring and return fresh lots after harvest",
  },
  {
    title: "Soil clinic",
    workScopes: ["soil-health", "agroecology"],
    lead: "We provide accessible soil analysis and organic compost trials for peri-urban farms",
    method: "Agronomists measure organic carbon, microbial activity and cover crop biomass each quarter",
    outcome: "Participating orchards rebuild topsoil moisture retention without synthetic inputs",
  },
  {
    title: "Canopy corridor",
    workScopes: ["reforestation", "biodiversity-monitoring"],
    lead: "We organise native tree planting along heat-stressed streets and upland pasture edges",
    method: "Neighbourhood nurseries propagate local oaks and shelterbelt shrubs from collected acorns",
    outcome: "Shaded hedgerows cool urban blocks and reconnect fragmented songbird nesting habitat",
  },
  {
    title: "Solar microgrid",
    workScopes: ["renewable-energy", "climate-adaptation"],
    lead: "We plan cooperative solar installation and battery storage for rural community halls",
    method: "Local electricians train apprentices on rooftop racking, inverter safety and load balancing",
    outcome: "Emergency clinics and cold storage rooms keep steady power during winter grid outages",
  },
  {
    title: "Cistern network",
    workScopes: ["water-stewardship", "climate-adaptation"],
    lead: "We build neighbourhood rainwater harvesting cisterns for terraced hillside gardens",
    method: "Masons install leaf diverters, gravity-fed drip lines and ferrocement storage tanks",
    outcome: "Household orchards keep steady irrigation through extended dry seasons",
  },
  {
    title: "Sensor collective",
    workScopes: ["biodiversity-monitoring", "climate-adaptation"],
    lead: "We operate open air quality monitoring stations and seasonal species identification walks",
    method: "Residents calibrate particulate sensors and verify pollinator transect counts each month",
    outcome: "Public dashboards help schools adjust outdoor schedules during smoke events",
  },
  {
    title: "Neighbourhood workshop",
    workScopes: ["circular-economy", "mutual-aid"],
    lead: "We run weekly bicycle repair clinics and surplus food redistribution hubs",
    method: "Volunteer mechanics rebuild donated frames while drivers collect unsold market produce",
    outcome: "Commuters keep reliable transport and families receive fresh groceries without cost",
  },
  {
    title: "Civic archive",
    workScopes: ["community-governance", "cultural-heritage"],
    lead: "We facilitate community mediation circles and recorded oral history interviews",
    method: "Facilitators guide neighbourhood land agreements and transcribe elders' land stories",
    outcome: "Shared archives preserve local stewardship memory for younger generations",
  },
  {
    title: "River corridor",
    workScopes: ["restoration", "watershed-care"],
    lead: "We carry out river restoration and riparian willow staking along eroding stream banks",
    method: "Hydrologists map culvert barriers and monitor gravel spawning beds after heavy storms",
    outcome: "Reconnected floodplain meadows slow peak flows and cool summer stream temperatures",
  },
  {
    title: "Open field library",
    workScopes: ["open-science", "data-stewardship"],
    lead: "We maintain research data stewardship handbooks and systematic review summaries",
    method: "Librarians curate plain-language field protocols and open ecological datasets for towns",
    outcome: "Grassroots teams reuse verified field methods without repeating costly baseline studies",
  },
];

const PLACES = [
  "Oaxaca, Mexico",
  "Awka, Nigeria",
  "São Paulo, Brazil",
  "Kyoto, Japan",
  "Bristol, United Kingdom",
  "Medellín, Colombia",
  "Nairobi, Kenya",
  "Chiang Mai, Thailand",
  "Portland, Oregon",
  "Toulouse, France",
] as const;

const ORG_TYPE_SETS: readonly (readonly string[])[] = [
  ["nonprofit"],
  ["community-group"],
  ["cooperative", "nonprofit"],
  ["community-group", "cooperative"],
  ["research-institute"],
  ["other"],
  [],
];

type SourceSeedRow = {
  project_uri: string;
  status: string;
  permission_until: string;
  cid: string;
  content_hash: string;
  extraction_version: string;
  checked_at: string;
  fetched_at: string;
  source_indexed_at: string;
  publisher_name: string | null;
  place_name: string | null;
  organization_types: string[];
  organization_description: string | null;
  work_scope: string[];
};

type EvidencePayload = {
  id: string;
  projectUri: string;
  projectName: string;
  sourceUri: string;
  sourceUrl: string;
  cid: string;
  contentHash: string;
  fieldPath: string;
  passage: string;
  sourceCreatedAt: string;
  sourceIndexedAt: string;
  fetchedAt: string;
  extractionVersion: string;
  kind: "work";
  position: number;
};

type EvidenceSeedRow = {
  id: string;
  project_uri: string;
  lexical_text: string;
  evidence: EvidencePayload;
};

type ExplainRow = { "QUERY PLAN": string };
type CountRow = { count: number };

function parseScaleDatabaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Error("dedicated_loopback_scale_database_required");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)
    || !LOOPBACK_HOSTS.has(url.hostname)
    || url.pathname !== SCALE_DATABASE_PATH
    || url.search !== ""
    || url.hash !== "") {
    throw Error("dedicated_loopback_scale_database_required");
  }
  return url;
}

function buildSeed(count: number, nowMs: number): { sources: SourceSeedRow[]; evidence: EvidenceSeedRow[] } {
  const sources: SourceSeedRow[] = [];
  const evidence: EvidenceSeedRow[] = [];
  const checkedAt = new Date(nowMs).toISOString();
  const permissionUntil = new Date(nowMs + 72 * 60 * 60 * 1000).toISOString();

  for (let n = 0; n < count; n++) {
    const uri = projectUri(n);
    const cid = projectCid(n);
    const primary = TOPICS[n % TOPICS.length]!;
    const secondary = TOPICS[(n + 5) % TOPICS.length]!;
    const region = PLACES[n % PLACES.length]!;
    const name = `${primary.title} ${n + 1}`;
    const fetchedAt = new Date(nowMs - (n % 3_600) * 1_000).toISOString();
    const sourceCreatedAt = new Date(nowMs - (n + 1) * 3_600_000).toISOString();
    const sourceIndexedAt = new Date(nowMs - (n + 1) * 3_600_000 + 600_000).toISOString();
    const sourceUrl = `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?${new URLSearchParams({ uri })}`;

    const passages: readonly [string, string][] = [
      ["$.shortDescription", `${primary.lead} in ${region}.`],
      ["$.shortDescription", `${primary.method} for cohort ${n + 1}.`],
      ["$.description.value", `${primary.outcome} near ${region}.`],
      ["$.description.value", `${secondary.lead} alongside ${primary.title.toLowerCase()} stewards in ${region}.`],
      ["$.description.value", `${secondary.method} with neighbouring groups during cycle ${n + 1}.`],
    ];
    const contentHash = sha256(JSON.stringify({ name, sourceCreatedAt, passages }));
    const organizationTypes = [...ORG_TYPE_SETS[n % ORG_TYPE_SETS.length]!];
    const workScope = [...new Set([...primary.workScopes, ...secondary.workScopes])].sort();

    sources.push({
      project_uri: uri,
      status: "indexed",
      permission_until: permissionUntil,
      cid,
      content_hash: contentHash,
      extraction_version: PROJECT_EXTRACTION_VERSION,
      checked_at: checkedAt,
      fetched_at: fetchedAt,
      source_indexed_at: sourceIndexedAt,
      publisher_name: n % 7 === 0 ? null : `${primary.title} Collective ${n + 1}`,
      place_name: n % 3 === 0 ? null : region,
      organization_types: organizationTypes,
      organization_description: n % 6 === 0 ? null
        : `${primary.title} stewards in ${region} maintain public records and shared tools for local initiatives. Members welcome neighbouring groups working on ${secondary.title.toLowerCase()}.`,
      work_scope: workScope,
    });

    for (const [position, [fieldPath, passage]] of passages.entries()) {
      const id = sha256(JSON.stringify([uri, fieldPath, position, passage]));
      evidence.push({
        id,
        project_uri: uri,
        lexical_text: partnerLexicalText(expandPartnerText(passage)),
        evidence: {
          id,
          projectUri: uri,
          projectName: name,
          sourceUri: uri,
          sourceUrl,
          cid,
          contentHash,
          fieldPath,
          passage,
          sourceCreatedAt,
          sourceIndexedAt,
          fetchedAt,
          extractionVersion: PROJECT_EXTRACTION_VERSION,
          kind: "work",
          position,
        },
      });
    }
  }

  return { sources, evidence };
}

function formatPlan(rows: readonly ExplainRow[]): string {
  return rows.map((row) => row["QUERY PLAN"]).join("\n");
}

async function seedIndex(adminSql: postgres.Sql, count: number): Promise<number> {
  const started = performance.now();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { sources, evidence } = buildSeed(count, nowMs);

  await adminSql`truncate private.weave_project_index_evidence, private.weave_project_index_source, private.weave_project_index_checkpoint`;

  for (let offset = 0; offset < sources.length; offset += SOURCE_BATCH_SIZE) {
    const batch = sources.slice(offset, offset + SOURCE_BATCH_SIZE);
    await adminSql`
      insert into private.weave_project_index_source (
        project_uri, status, permission_until, cid, content_hash, extraction_version,
        checked_at, fetched_at, source_indexed_at,
        publisher_name, place_name, organization_types, organization_description, work_scope
      )
      select
        r.project_uri, r.status, r.permission_until, r.cid, r.content_hash, r.extraction_version,
        r.checked_at, r.fetched_at, r.source_indexed_at,
        r.publisher_name, r.place_name, r.organization_types, r.organization_description, r.work_scope
      from jsonb_to_recordset(${adminSql.json(batch)}) as r(
        project_uri text,
        status text,
        permission_until timestamptz,
        cid text,
        content_hash text,
        extraction_version text,
        checked_at timestamptz,
        fetched_at timestamptz,
        source_indexed_at timestamptz,
        publisher_name text,
        place_name text,
        organization_types text[],
        organization_description text,
        work_scope text[]
      )
    `;
  }

  for (let offset = 0; offset < evidence.length; offset += EVIDENCE_BATCH_SIZE) {
    const batch = evidence.slice(offset, offset + EVIDENCE_BATCH_SIZE);
    await adminSql`
      insert into private.weave_project_index_evidence (id, project_uri, lexical_text, evidence)
      select r.id, r.project_uri, r.lexical_text, r.evidence
      from jsonb_to_recordset(${adminSql.json(batch)}) as r(
        id text,
        project_uri text,
        lexical_text text,
        evidence jsonb
      )
    `;
  }

  await adminSql`
    insert into private.weave_project_index_checkpoint (
      singleton, revision, manifest_generation, manifest_hash, next_offset, project_count, completed_at, updated_at
    ) values (
      true, 1, 1, ${sha256(`scale-seed:${count}`)}, 0, ${count}, ${nowIso}::timestamptz, ${nowIso}::timestamptz
    )
  `;

  await adminSql`analyze private.weave_project_index_source, private.weave_project_index_evidence, private.weave_project_index_checkpoint`;
  return performance.now() - started;
}

const database = process.env.WEAVE_INDEX_SCALE_DATABASE_URL;
let sql: postgres.Sql | undefined;
let explainSql: postgres.Sql | undefined;
let reader: PublicProjectReader | undefined;

before(async () => {
  if (!database) return;
  const url = parseScaleDatabaseUrl(database);
  sql = postgres(database, { max: 1, prepare: false, onnotice: () => {} });
  await sql.unsafe(`drop schema if exists private, extensions cascade;
    create schema private; create schema extensions;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
      if not exists(select 1 from pg_roles where rolname='weave_scale_index') then
        create role weave_scale_index login password 'weave_scale_index_only' nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
      else
        alter role weave_scale_index with login password 'weave_scale_index_only' nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
      end if;
    end $$;`);
  for (const file of CANDIDATE_FILES) {
    await sql.unsafe(await readFile(new URL(file, import.meta.url), "utf8"));
  }
  await sql`grant weave_index_job to weave_scale_index`;
  const readerUrl = new URL(url.href);
  readerUrl.username = "weave_scale_index";
  readerUrl.password = "weave_scale_index_only";
  reader = await connectPublicProjectReader(readerUrl.href);
  explainSql = postgres(readerUrl.href, { max: 1, prepare: false, onnotice: () => {} });
});

after(async () => {
  await reader?.close();
  await explainSql?.end({ timeout: 2 });
  await sql?.end({ timeout: 2 });
});

test("refuses database addresses outside the dedicated loopback scale database and builds 5 valid passages per project", () => {
  for (const allowed of [
    "postgres://postgres@127.0.0.1:5432/weave_index_scale",
    "postgresql://postgres:local@localhost:5432/weave_index_scale",
    "postgres://postgres@[::1]:5432/weave_index_scale",
  ]) {
    assert.equal(parseScaleDatabaseUrl(allowed).pathname, SCALE_DATABASE_PATH, allowed);
  }
  for (const refused of [
    "",
    "not-a-url",
    "http://127.0.0.1:5432/weave_index_scale",
    "postgres://postgres@db.example.supabase.co:5432/weave_index_scale",
    "postgres://postgres@127.0.0.2:5432/weave_index_scale",
    "postgres://postgres@127.0.0.1.example.test:5432/weave_index_scale",
    "postgres://postgres@127.0.0.1:5432/postgres",
    "postgres://postgres@127.0.0.1:5432/weave_match_eval",
    "postgres://postgres@127.0.0.1:5432/weave_index_scale/extra",
    "postgres://postgres@127.0.0.1:5432/weave_index_scale?host=remote.example",
    "postgres://postgres@127.0.0.1:5432/weave_index_scale?sslmode=disable",
    "postgres://postgres@127.0.0.1:5432/weave_index_scale#fragment",
  ]) {
    assert.throws(() => parseScaleDatabaseUrl(refused), /dedicated_loopback_scale_database_required/u, refused);
  }

  const seeded = buildSeed(12, Date.parse("2026-12-25T00:00:00Z"));
  assert.equal(seeded.sources.length, 12);
  assert.equal(seeded.evidence.length, 12 * PASSAGES_PER_PROJECT);
  assert.equal(new Set(seeded.sources.map((row) => row.project_uri)).size, 12);
  assert.equal(new Set(seeded.evidence.map((row) => row.id)).size, 12 * PASSAGES_PER_PROJECT);
  for (const source of seeded.sources) {
    assert.equal(parseProjectUri(source.project_uri).uri, source.project_uri);
    if (source.publisher_name !== null) assert.ok(isProjectLabel(source.publisher_name));
    if (source.place_name !== null) assert.ok(isProjectLabel(source.place_name));
    assert.ok(source.organization_types.every(isOrganizationType));
    assert.ok(source.work_scope.every(isWorkScope));
  }
  for (const row of seeded.evidence) {
    assert.ok(row.lexical_text.length > 0);
    assert.equal(parseProjectEvidence(row.evidence).id, row.id);
  }
  assert.ok(seeded.evidence.some((row) => row.lexical_text.includes("mapmaking")));
});

for (const count of SCALE_COUNTS) {
  test(`measures list read and shortlist at ${count} initiatives with EXPLAIN (ANALYZE, BUFFERS)`, {
    skip: !database,
    timeout: 120_000,
  }, async () => {
    const adminSql = sql;
    const listExplainSql = explainSql;
    const listReader = reader;
    if (!adminSql || !listExplainSql || !listReader) assert.fail("scale database connection not initialized");

    const seedMs = await seedIndex(adminSql, count);
    const [sourceCount] = await adminSql<CountRow[]>`select count(*)::int as count from private.weave_project_index_source`;
    const [evidenceCount] = await adminSql<CountRow[]>`select count(*)::int as count from private.weave_project_index_evidence`;
    assert.equal(sourceCount?.count, count);
    assert.equal(evidenceCount?.count, count * PASSAGES_PER_PROJECT);

    const listStarted = performance.now();
    const snapshot = await listReader.load();
    const listReadMs = performance.now() - listStarted;
    assert.equal(snapshot.cards.length, count);
    assert.equal(snapshot.checkpoint?.offset, 0);
    assert.notEqual(snapshot.checkpoint?.completedAt ?? null, null);
    assert.equal(snapshot.cards[0]?.passages.length, 2);

    const listPlan = await listExplainSql.begin(async (tx): Promise<string> => {
      await tx`set transaction read only`;
      const rows = await tx<ExplainRow[]>`
        explain (analyze, buffers)
        with cards as (
          select s.project_uri, s.fetched_at, s.publisher_name, s.place_name, s.organization_types, s.work_scope,
            s.organization_description,
            min(e.evidence->>'projectName') as name,
            min(e.evidence->>'sourceUrl') as source_url,
            least(min((e.evidence->>'sourceCreatedAt')::timestamptz), min((e.evidence->>'sourceIndexedAt')::timestamptz),
              s.fetched_at) as shared_at,
            (array_agg(e.evidence->>'passage' order by (e.evidence->>'position')::int nulls last, e.id))[1:2] as passages,
            string_agg(e.evidence->>'passage', ' ' order by (e.evidence->>'position')::int nulls last, e.id) as text
          from private.weave_project_index_source s
          join private.weave_project_index_evidence e
            on e.project_uri = s.project_uri and e.evidence->>'projectUri' = s.project_uri and e.evidence->>'cid' = s.cid
          where ${shownProject(tx)}
          group by s.project_uri, s.fetched_at, s.publisher_name, s.place_name, s.organization_types, s.work_scope,
            s.organization_description
        )
        select coalesce((select jsonb_agg(jsonb_build_object(
            'uri', c.project_uri, 'name', c.name, 'passages', to_jsonb(c.passages),
            'text', concat_ws(' ', c.text, c.organization_description),
            'sourceUrl', c.source_url, 'organizationTypes', to_jsonb(c.organization_types),
            'workScopes', to_jsonb(c.work_scope),
            'sharedAt', to_char(c.shared_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
            'checkedAt', to_char(c.fetched_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          ) || jsonb_strip_nulls(jsonb_build_object('publisher', c.publisher_name, 'place', c.place_name))
          order by c.shared_at desc, c.project_uri desc) from cards c), '[]'::jsonb) as cards,
          (select jsonb_build_object('offset', c.next_offset,
              'completedAt', to_char(c.completed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
            from private.weave_project_index_checkpoint c where c.singleton) as checkpoint
      `;
      return formatPlan(rows);
    });
    assert.match(listPlan, /Execution Time:/u);

    const shortlistStarted = performance.now();
    const [shortlistRow] = await adminSql<{ evidence: unknown }[]>`
      select private.weave_public_project_shortlist(${SHORTLIST_QUERY}::text, ${SHORTLIST_LIMIT}::integer) as evidence
    `;
    const shortlistMs = performance.now() - shortlistStarted;
    const shortlistEvidence = shortlistRow?.evidence;
    if (!Array.isArray(shortlistEvidence)) assert.fail("expected shortlist evidence array");
    assert.equal(shortlistEvidence.length, SHORTLIST_LIMIT);
    assert.ok(parseProjectEvidence(shortlistEvidence[0]).id.length > 0);

    const shortlistFunctionPlan = formatPlan(await adminSql<ExplainRow[]>`
      explain (analyze, buffers)
      select private.weave_public_project_shortlist(${SHORTLIST_QUERY}::text, ${SHORTLIST_LIMIT}::integer) as evidence
    `);
    assert.match(shortlistFunctionPlan, /Execution Time:/u);

    // Explain the shortlist SQL body directly as well, because set search_path = '' prevents
    // PostgreSQL from inlining the function plan into the outer Result node.
    const shortlistBodyPlan = formatPlan(await adminSql<ExplainRow[]>`
      explain (analyze, buffers)
      with terms as (
        select private.weave_public_project_lexical_query(${SHORTLIST_QUERY}::text) as query
      ), ranked as (
        select e.id, e.project_uri, e.evidence, s.fetched_at,
          pg_catalog.ts_rank_cd(e.search_document, t.query) as rank
        from terms t
        join private.weave_project_index_evidence e on e.search_document @@ t.query
        join private.weave_project_index_source s using (project_uri)
        where s.status in ('indexed', 'failed')
          and s.permission_until > now()
          and s.fetched_at >= now() - interval '7 days'
      ), per_project as (
        select * from (
          select *, row_number() over (partition by project_uri order by rank desc, id) as passage_number
          from ranked
        ) p where passage_number <= 2
      ), limited as (
        select id, rank, passage_number, evidence || pg_catalog.jsonb_build_object('fetchedAt', fetched_at) as evidence
        from per_project order by passage_number, rank desc, id limit greatest(0, least(coalesce(${SHORTLIST_LIMIT}::integer, 80), 80))
      )
      select coalesce(pg_catalog.jsonb_agg(evidence order by passage_number, rank desc, id), '[]'::jsonb) from limited
    `);
    assert.match(shortlistBodyPlan, /Execution Time:/u);

    console.log([
      `\n=== Project index scale measurement: ${count} initiatives (${count * PASSAGES_PER_PROJECT} passages) ===`,
      `seed_ms=${seedMs.toFixed(1)}`,
      `list_read_ms=${listReadMs.toFixed(1)} cards=${snapshot.cards.length}`,
      "--- EXPLAIN (ANALYZE, BUFFERS): list read ---",
      listPlan,
      `shortlist_ms=${shortlistMs.toFixed(1)} passages=${shortlistEvidence.length} query=${JSON.stringify(SHORTLIST_QUERY)}`,
      "--- EXPLAIN (ANALYZE, BUFFERS): private.weave_public_project_shortlist ---",
      shortlistFunctionPlan,
      "--- EXPLAIN (ANALYZE, BUFFERS): shortlist query body ---",
      shortlistBodyPlan,
    ].join("\n"));
  });
}
