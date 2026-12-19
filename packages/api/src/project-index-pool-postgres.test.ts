import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { refreshAllPublicProjects } from "./project-index-all-public.ts";
import { indexDatabase, publicRead } from "./project-index-db.ts";
import { connectProjectIndex } from "./project-index-postgres.ts";
import { createHypercertsSource } from "./project-index-source.ts";
import { connectPublicInitiativeReader, type PublicInitiativeReader } from "./public-initiative-store.ts";
import { createPublicInitiative } from "./public-initiative.ts";
import { connectPublicProjectReader, type PublicProjectReader } from "./public-projects-store.ts";
import { startPooler, type Pooler } from "./test-data/pooler.ts";
import { projectDid, projectListing, projectView } from "./test-data/public-projects.ts";

// A disposable loopback database that trusts loopback logins: this suite drops and recreates the private schema.
// The pooler is the stand-in in test-data/pooler.ts, so this is fixture proof, not proof of hosted Supavisor.
const database = process.env.WEAVE_INDEX_POOL_TEST_DATABASE_URL;
const candidate = (name: string) => readFile(new URL(`../../../supabase/candidates/${name}.sql`, import.meta.url), "utf8");
/** The login's connection limit, as hosted. */
const LIMIT = 8;
/** Each read of an initiative takes this long in the database, so reads asked for together overlap. */
const READ_SECONDS = 0.1;
let admin: postgres.Sql;
let pooler: Pooler;
let pooled: string;

before(async () => {
  if (!database) return;
  const url = new URL(database);
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/weave_index_pool_test")
    throw Error("dedicated_loopback_index_pool_test_database_required");
  admin = postgres(database, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`
    do $$ begin
      if not exists(select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
      if not exists(select 1 from pg_roles where rolname = 'weave_workspace_runtime') then create role weave_workspace_runtime; end if;
      if not exists(select 1 from pg_roles where rolname = 'weave_index_pool_fixture') then
        create role weave_index_pool_fixture login nosuperuser nobypassrls nocreatedb nocreaterole noreplication connection limit ${LIMIT};
      end if;
    end $$;
    drop schema if exists private cascade;
    create schema private;
    create schema if not exists extensions;`);
  for (const name of ["weave-project-index", "weave-project-index-card-facts", "weave-project-index-work-scope",
    "weave-project-index-organization-description"]) await admin.unsafe(await candidate(name));
  // Stands in for the listings function, whose own suite covers it, and makes each read last.
  await admin.unsafe(`
    create function private.weave_public_support_listings(text)
      returns table(kind text, uri text, cid text, rkey text, record jsonb) language sql volatile
      as $$ select null::text, null::text, null::text, null::text, null::jsonb from pg_sleep(${READ_SECONDS}) where false $$;
    grant execute on function private.weave_public_support_listings(text) to weave_index_job;
    grant weave_index_job to weave_index_pool_fixture;`);
  pooler = await startPooler({ host: url.hostname, port: Number(url.port || 5432) }, "transaction");
  url.username = "weave_index_pool_fixture";
  url.password = "";
  url.port = String(pooler.port);
  pooled = url.href;
});
after(async () => {
  await pooler?.close();
  await admin?.end({ timeout: 1 });
});
const integration = (name: string, run: () => Promise<void>) => test(name, { skip: !database, timeout: 60_000 }, run);
const held = async () => {
  const [row] = await admin<{ count: number }[]>`select count(*)::integer as count from pg_stat_activity where usename = 'weave_index_pool_fixture'`;
  return row!.count;
};
const PROJECTS = 12;
// A page's address needs a record key of the kind Certified makes, which the shared fixture does not use.
const uris = Array.from({ length: PROJECTS }, (_, n) => `at://${projectDid(n)}/org.hypercerts.collection/3m6bq4seedlib`);
/** The handler as one function instance runs it, over its own reader. */
const instance = (reader: PublicInitiativeReader) => {
  const handler = createPublicInitiative({ reader: async () => reader, detail: () => null });
  return (uri: string) => handler(new Request(`https://weave.example/api/public-initiative?uri=${encodeURIComponent(uri)}`));
};

integration("the daily refresh runs whole through the transaction pooler, beside public reads", async () => {
  const index = await connectProjectIndex(pooled);
  const reader = await connectPublicProjectReader(pooled);
  try {
    let reading = true;
    let reads = 0;
    const visitors = (async () => { while (reading) { await reader.load(); reads++; } })();
    const report = await refreshAllPublicProjects({
      source: createHypercertsSource({ wait: async () => undefined,
        fetch: projectListing({ views: uris.map((uri, n) => ({ ...projectView(n), uri })) }) }),
      hosts: { resolve: async () => ({ status: "found" as const, host: "certified.one" }) },
      store: index.store, deadline: Date.now() + 60_000, wait: async () => undefined,
    }).finally(() => { reading = false; });
    await visitors;
    assert.equal(report.status, "complete");
    assert.ok(reads > 1, `${reads} reads`);
    assert.equal((await reader.load()).cards.length, PROJECTS);
    assert.equal((await index.store.state()).projects.filter(({ shown }) => shown).length, PROJECTS);
  } finally { await Promise.all([reader.close(), index.close()]); }
});

integration("three times the login's limit of warm functions all answer, asked one by one or all at once", async () => {
  const lists: PublicProjectReader[] = [];
  const pages: PublicInitiativeReader[] = [];
  try {
    // Every instance keeps its two clients open and unused afterwards, as a suspended function does.
    for (let n = 0; n < LIMIT * 3; n++) {
      const list = await connectPublicProjectReader(pooled);
      const page = await connectPublicInitiativeReader(pooled);
      lists.push(list);
      pages.push(page);
      assert.equal((await list.load()).cards.length, PROJECTS);
    }
    const functions = pages.map(instance);
    assert.ok(await held() <= 2, "one caller at a time needs no more than a connection or two");
    const before = pooler.refused;
    const answers = await Promise.all(functions.map((get, n) => get(uris[n % PROJECTS]!)));
    assert.deepEqual(answers.map(({ status }) => status), answers.map(() => 200));
    assert.ok(pooler.refused > before, "the burst reached the login's limit, and the reads refused were run again");
    assert.ok(await held() <= LIMIT);
  } finally { await Promise.all([...lists, ...pages].map((reader) => reader.close())); }
});

integration("with every connection in use a page answers 503 within three seconds, and 200 once one is free", async () => {
  const busy = Array.from({ length: LIMIT }, () => indexDatabase(pooled));
  const reader = await connectPublicInitiativeReader(pooled);
  const get = instance(reader);
  let free = () => {};
  const until = new Promise<void>((resolve) => { free = resolve; });
  const started: Promise<void>[] = [];
  const work = busy.map((sql) => {
    let begun = () => {};
    started.push(new Promise<void>((resolve) => { begun = resolve; }));
    // Work that keeps its connection, which a public read never does for longer than four seconds.
    return sql.begin(async (tx) => { await tx`select 1`; begun(); await until; });
  });
  try {
    await Promise.all(started);
    const asked = performance.now();
    const refused = await get(uris[0]!);
    assert.deepEqual([refused.status, refused.headers.get("cache-control"), await refused.json()],
      [503, "no-store", { error: "public_initiative_unavailable" }]);
    assert.ok(performance.now() - asked < 3_000);
    const retried = get(uris[0]!);
    setTimeout(free, 300);
    assert.equal((await retried).status, 200);
  } finally {
    free();
    await Promise.all(work);
    await Promise.all([reader.close(), ...busy.map((sql) => sql.end({ timeout: 1 }))]);
  }
});

integration("a read's limits end with it, and a read left open gives its connection back", async () => {
  const first = indexDatabase(pooled), second = indexDatabase(pooled);
  const limits = (tx: postgres.ISql) => tx<{ statement: string; idle: string; readonly: string }[]>`
    select current_setting('statement_timeout') as statement, current_setting('idle_in_transaction_session_timeout') as idle,
      current_setting('transaction_read_only') as readonly`;
  try {
    const [inside] = await publicRead(first, (tx) => limits(tx));
    assert.deepEqual({ ...inside }, { statement: "4s", idle: "4s", readonly: "on" });
    // The pooler drops what a connection asks for, and the next client on it sees no trace of the read.
    const [outside] = await limits(second);
    assert.deepEqual({ ...outside }, { statement: "0", idle: "0", readonly: "off" });
    await assert.rejects(publicRead(first, async (tx) => { await tx`select 1`; await new Promise((resolve) => setTimeout(resolve, 5_000)); }));
    const [open] = await admin<{ count: number }[]>`select count(*)::integer as count from pg_stat_activity
      where usename = 'weave_index_pool_fixture' and state like 'idle in transaction%'`;
    assert.equal(open!.count, 0);
  } finally { await Promise.all([first.end({ timeout: 1 }), second.end({ timeout: 1 })]); }
});
