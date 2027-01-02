// Matching for a signed-in project at 500 and 2,000 initiatives: the public snapshot its device ranks against and
// the search for its published listings, before and after supabase/candidates/weave-matching-query-once.sql.
// It proves that candidate changes no answer, owner or grant and reads each search's words once, and prints timings.
//
// Set both to run it against a dedicated, disposable local database, whose Weave schemas it drops and recreates:
//   WEAVE_MATCH_SCALE_DATABASE_URL=postgres://postgres@127.0.0.1:5432/weave_match_scale \
//   WEAVE_MATCH_SCALE_BASELINE=/path/to/20261105082413_weave_private_accounts.sql \
//     node --test packages/api/src/matching-scale-postgres.test.ts
// The baseline is the website's migration of that name. Unset, as in CI, the measurements skip.
// Synthetic projects and listings only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { parsePublicEvidenceSnapshot } from "./matching-contract.ts";
import { rankListingShortlist } from "./matching-provider.ts";
import { sha256 } from "./project-index-source.ts";
import { parseScaleDatabaseUrl, SCALE_COUNTS, seedIndex, TOPICS } from "./test-data/index-scale.ts";
import { projectCid, projectDid, projectUri } from "./test-data/public-projects.ts";

const SAMPLES = 7;
/** What one search may return, set in the two functions. */
const SEARCHES = 10, LISTINGS_PER_SEARCH = 75, PASSAGES_PER_SEARCH = 80;
/** The website's order of the migrations matching needs. */
const CANDIDATES = ["certified-private-access", "weave-matching", "weave-project-index", "weave-matching-vectors",
  "weave-project-oauth", "weave-project-workspaces", "weave-team-content", "weave-public-evidence-snapshot",
  "weave-project-discovery", "weave-workspace-invites", "weave-support-publication", "weave-open-ended-sharing",
  "weave-initiative-deletion", "weave-project-index-card-facts", "weave-project-index-work-scope",
  "weave-project-index-organization-description", "weave-public-support-listings", "weave-publish-from-draft",
  "weave-retire-private-saves", "weave-matching-published-listings"];
/** Broad, narrow, accented and empty searches, with limits below, at and above the cap. */
const PUBLIC_SEARCHES: readonly [string, number | null][] = [
  ["wetland restoration mapmaking", 80], ["neighbourhood volunteer monitoring", 3], ["séed sáving", 80],
  ["community river soil solar archive", 500], ["rainwater", null], ["nothing-matches-this", 80], ["", 80], ["wetland", 0],
];

const database = process.env.WEAVE_MATCH_SCALE_DATABASE_URL;
const baseline = process.env.WEAVE_MATCH_SCALE_BASELINE;
const candidate = (name: string) => readFile(new URL(`../../../supabase/candidates/${name}.sql`, import.meta.url), "utf8");
let sql: postgres.Sql;

before(async () => {
  if (!database) return;
  parseScaleDatabaseUrl(database, "/weave_match_scale");
  if (!baseline) throw Error("match_scale_baseline_required");
  sql = postgres(database, { max: 1, prepare: false, onnotice: () => {} });
});
after(async () => { await sql?.end(); });

/** Every schema from nothing, so each size starts from the functions as they are applied today. */
async function install() {
  await sql.unsafe("drop schema if exists weave_workspace, weave_project_oauth, weave_auth, weave, auth, private, extensions cascade");
  await sql.unsafe(await readFile(new URL("../test-fixtures/weave-matching-postgres-setup.sql", import.meta.url), "utf8"));
  await sql`alter table auth.users add column email_confirmed_at timestamptz`;
  await sql.unsafe(await readFile(baseline!, "utf8"));
  for (const name of CANDIDATES) await sql.unsafe(await candidate(name));
}

const workspaceId = (n: number) => `71000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const numbered = (group: number, n: number) => `7${group}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";
function recordKey(n: number) {
  let text = "";
  for (let value = n; text.length < 9; value = Math.floor(value / ALPHABET.length)) text = ALPHABET[value % ALPHABET.length]! + text;
  return `3mls${text}`;
}

/**
 * A linked project for every initiative, each with one published need and one published offer. The first has five of
 * each, the ten a search reads. Three listings in a row share a creation time, so equal ranks fall to the address.
 */
async function seedListings(count: number): Promise<number> {
  const links = [], listings = [];
  const newest = Date.now() - 60_000;
  for (let n = 0; n < count; n++) {
    links.push({ id: workspaceId(n), project_uri: projectUri(n), did: projectDid(n), cid: projectCid(n) });
    for (let i = 0; i < (n === 0 ? SEARCHES / 2 : 1); i++) for (const kind of ["need", "offer"] as const) {
      const topic = TOPICS[(n + i + (kind === "need" ? 0 : 5)) % TOPICS.length]!;
      const serial: number = listings.length;
      listings.push({
        workspace_id: workspaceId(n), kind, entry_id: numbered(2, serial), rkey: recordKey(serial), operation_id: numbered(3, serial),
        cid: `b${sha256(String(serial)).replace(/[^a-f2-7]/gu, "a").slice(0, 58)}`,
        record: {
          $type: "com.regencommons.weave.supportListing", projectUri: projectUri(n), kind,
          title: kind === "need" ? `Partners for ${topic.title.toLowerCase()} ${n + 1}` : `${topic.title} practice ${n + 1}`,
          description: `${kind === "need" ? topic.lead : topic.method}.`, capitalForms: ["social"], status: "open",
          createdAt: new Date(newest - Math.floor(serial / 3) * 60_000).toISOString(),
        },
      });
    }
  }
  await sql`insert into weave_workspace.project_links(id, project_uri, repository_did, group_did, cid)
    select id, project_uri, did, did, cid from jsonb_to_recordset(${sql.json(links)}) as r(id uuid, project_uri text, did text, cid text)`;
  await sql`insert into weave_workspace.support_listings(workspace_id, kind, entry_id, rkey, operation_id, entry_revision,
      record_value, status, cid, source)
    select workspace_id, kind, entry_id, rkey, operation_id, 1, record, 'published', cid, 'draft'
    from jsonb_to_recordset(${sql.json(listings)}) as r(workspace_id uuid, kind text, entry_id uuid, rkey text,
      operation_id uuid, cid text, record jsonb)`;
  // As a table is once autovacuum has been by. Until then a search also reads the words index's list of new rows.
  await sql`vacuum analyze`;
  return listings.length;
}

type Shortlist = { groups: { candidates: unknown[]; publicEvidence: unknown[] }[] };
const listingSearch = async (n: number) =>
  (await sql<{ found: Shortlist }[]>`select private.weave_listing_shortlist(${workspaceId(n)}) as found`)[0]!.found;
const publicSearch = async ([text, limit]: (typeof PUBLIC_SEARCHES)[number]) =>
  (await sql<{ found: unknown[] }[]>`select private.weave_public_project_shortlist(${text}, ${limit}::integer) as found`)[0]!.found;

/** Every answer compared: a spread of projects' listing searches, then the public searches on their own. */
async function answers(count: number) {
  const projects = Array.from({ length: 12 }, (_, i) => Math.floor((i * count) / 12));
  const found = [];
  for (const n of projects) found.push(await listingSearch(n));
  for (const search of PUBLIC_SEARCHES) found.push(await publicSearch(search));
  return found;
}
/** Who owns and may run the two functions, and how they run. */
const access = () => sql`select oid::regprocedure::text as name, proowner::regrole::text as owner, proacl::text as grants, prosecdef, provolatile, proconfig
  from pg_proc where oid in ('private.weave_public_project_shortlist(text,integer)'::regprocedure, 'private.weave_listing_shortlist(uuid)'::regprocedure)
  order by 1`;
/** How often one ten-listing search reads search words, counted by PostgreSQL itself, so no clock is involved. */
const wordReads = () => sql.begin(async (tx) => {
  const count = async () => Number((await tx`select coalesce(sum(calls), 0) as calls from pg_stat_xact_user_functions
    where schemaname = 'private' and funcname = 'weave_public_project_lexical_query'`)[0]!.calls);
  await tx`set local track_functions = 'all'`;
  const earlier = await count();
  await tx`select private.weave_listing_shortlist(${workspaceId(0)})`;
  return await count() - earlier;
});

async function timed<T>(run: () => T | Promise<T>): Promise<{ last: T; line: string }> {
  const times: number[] = [];
  let last!: T;
  for (let i = 0; i < SAMPLES; i++) {
    const started = performance.now();
    last = await run();
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  return { last, line: `median=${times[SAMPLES >> 1]!.toFixed(1)} min=${times[0]!.toFixed(1)} max=${times.at(-1)!.toFixed(1)} n=${SAMPLES}` };
}

for (const count of SCALE_COUNTS) {
  test(`matching at ${count} initiatives reads each search's words once and answers as it did`, { skip: !database, timeout: 120_000 }, async () => {
    await install();
    await seedIndex(sql, count);
    const listings = await seedListings(count);

    const snapshot = await timed(async () => (await sql`select private.weave_public_project_snapshot(${projectUri(0)}) as found`)[0]!.found);
    // However many initiatives there are, the device is sent a bounded part of them, and told so.
    const parsed = parsePublicEvidenceSnapshot({ ...snapshot.last, workspaceId: workspaceId(0) });
    assert.deepEqual([parsed.evidence.length, parsed.truncated, parsed.listings.length, parsed.listingsTruncated], [160, true, 100, true]);

    const [expected, granted, readsBefore, searchBefore, publicBefore] =
      [await answers(count), await access(), await wordReads(), await timed(() => listingSearch(0)), await timed(() => publicSearch(PUBLIC_SEARCHES[0]!))];
    await sql.unsafe(await candidate("weave-matching-query-once"));
    const readsAfter = await wordReads();
    assert.equal(readsAfter, SEARCHES, "one read of the words for each search, however many passages they match");
    assert.deepEqual(await answers(count), expected, "the same listings and passages, in the same order");
    assert.deepEqual(await access(), granted, "the same owner, grants and settings");

    const searchAfter = await timed(() => listingSearch(0)), publicAfter = await timed(() => publicSearch(PUBLIC_SEARCHES[0]!));
    const { groups } = searchAfter.last;
    assert.equal(groups.length, SEARCHES);
    assert.ok(groups.every(({ candidates, publicEvidence }) => candidates.length > 0 && candidates.length <= LISTINGS_PER_SEARCH
      && publicEvidence.length > 0 && publicEvidence.length <= PASSAGES_PER_SEARCH));
    const ranking = await timed(() => rankListingShortlist(workspaceId(0), searchAfter.last));
    assert.ok(ranking.last.results.length > 0);

    console.log([
      `\n=== Matching scale measurement: ${count} initiatives, ${listings} listings (ms) ===`,
      `public snapshot              ${snapshot.line}`,
      `listing search, before       ${searchBefore.line} word_reads=${readsBefore}`,
      `listing search, after        ${searchAfter.line} word_reads=${readsAfter}`,
      `one public search, before    ${publicBefore.line}`,
      `one public search, after     ${publicAfter.line}`,
      `ranking in the API           ${ranking.line}`,
    ].join("\n"));
  });
}
