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
import { shownProject } from "./project-index-db.ts";
import { parseProjectUri } from "./project-index-source.ts";
import { isOrganizationType, isProjectLabel, isWorkScope } from "./public-projects-contract.ts";
import { connectPublicProjectReader, type PublicProjectReader } from "./public-projects-store.ts";
import { buildSeed, parseScaleDatabaseUrl, PASSAGES_PER_PROJECT, SCALE_COUNTS, seedIndex } from "./test-data/index-scale.ts";

const SCALE_DATABASE_PATH = "/weave_index_scale";
const SHORTLIST_QUERY = "wetland restoration mapmaking";
const SHORTLIST_LIMIT = 80;
const CANDIDATE_FILES = [
  "../../../supabase/candidates/weave-project-index.sql",
  "../../../supabase/candidates/weave-project-index-card-facts.sql",
  "../../../supabase/candidates/weave-project-index-work-scope.sql",
  "../../../supabase/candidates/weave-project-index-organization-description.sql",
] as const;

type ExplainRow = { "QUERY PLAN": string };
type CountRow = { count: number };

function formatPlan(rows: readonly ExplainRow[]): string {
  return rows.map((row) => row["QUERY PLAN"]).join("\n");
}

const database = process.env.WEAVE_INDEX_SCALE_DATABASE_URL;
let sql: postgres.Sql | undefined;
let explainSql: postgres.Sql | undefined;
let reader: PublicProjectReader | undefined;

before(async () => {
  if (!database) return;
  const url = parseScaleDatabaseUrl(database, SCALE_DATABASE_PATH);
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
    assert.equal(parseScaleDatabaseUrl(allowed, SCALE_DATABASE_PATH).pathname, SCALE_DATABASE_PATH, allowed);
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
    assert.throws(() => parseScaleDatabaseUrl(refused, SCALE_DATABASE_PATH), /dedicated_loopback_scale_database_required/u, refused);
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
