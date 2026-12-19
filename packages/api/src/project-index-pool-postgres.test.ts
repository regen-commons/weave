import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { refreshAllPublicProjects } from "./project-index-all-public.ts";
import { boundedRead, indexDatabase } from "./project-index-db.ts";
import { connectProjectIndex } from "./project-index-postgres.ts";
import { createHypercertsSource } from "./project-index-source.ts";
import { connectPublicInitiativeReader, type PublicInitiativeReader } from "./public-initiative-store.ts";
import { createPublicInitiative } from "./public-initiative.ts";
import { connectPublicProjectReader, type PublicProjectReader } from "./public-projects-store.ts";
import { connectPulseJob } from "./pulse-store.ts";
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
/** The same logins without the pooler: a connection for each client, as in session mode. */
let direct: string;
let directPulse: string;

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
      if not exists(select 1 from pg_roles where rolname = 'weave_pulse_job') then create role weave_pulse_job; end if;
      if not exists(select 1 from pg_roles where rolname = 'weave_pulse_pool_fixture') then
        create role weave_pulse_pool_fixture login nosuperuser nobypassrls nocreatedb nocreaterole noreplication connection limit 1;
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
      returns table(kind text, uri text, cid text, rkey text, record jsonb) language plpgsql volatile
      as $$ begin perform pg_sleep(${READ_SECONDS}); return; end $$;
    grant execute on function private.weave_public_support_listings(text) to weave_index_job;
    grant weave_index_job to weave_index_pool_fixture;
    grant weave_pulse_job to weave_pulse_pool_fixture;`);
  pooler = await startPooler({ host: url.hostname, port: Number(url.port || 5432) });
  url.password = "";
  url.username = "weave_pulse_pool_fixture";
  directPulse = url.href;
  url.username = "weave_index_pool_fixture";
  direct = url.href;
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
/** The ones a client is keeping, leaving out those the pooler has ready for the next. */
const inUse = async () => {
  const [row] = await admin<{ count: number }[]>`select count(*)::integer as count from pg_stat_activity
    where usename = 'weave_index_pool_fixture' and state <> 'idle'`;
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

type Index = Awaited<ReturnType<typeof connectProjectIndex>>;
const refresh = (store: Index["store"]) => refreshAllPublicProjects({
  source: createHypercertsSource({ wait: async () => undefined,
    fetch: projectListing({ views: uris.map((uri, n) => ({ ...projectView(n), uri })) }) }),
  hosts: { resolve: async () => ({ status: "found" as const, host: "certified.one" }) },
  store, deadline: Date.now() + 60_000, wait: async () => undefined,
});
/** Every connection the login may have, each in a transaction that lasts until `done` settles. */
async function everyConnection(done: (tx: postgres.TransactionSql) => PromiseLike<unknown>) {
  const clients = Array.from({ length: LIMIT }, () => indexDatabase(pooled));
  const started: Promise<void>[] = [];
  const work = clients.map((sql) => {
    let begun = () => {};
    started.push(new Promise<void>((resolve) => { begun = resolve; }));
    return sql.begin(async (tx) => { await tx`select 1`; begun(); await done(tx); });
  });
  await Promise.all(started);
  return { async close() { await Promise.all(work); await Promise.all(clients.map((sql) => sql.end({ timeout: 1 }))); } };
}

// First, because the pooler keeps the connections it has opened, and these sessions need all of them.
integration("without the pooler, both daily jobs outwait a login that is full for twelve seconds", async () => {
  const full = [...Array.from({ length: LIMIT }, () => postgres(direct, { max: 1 })), postgres(directPulse, { max: 1 })];
  const free = () => Promise.all(full.map((sql) => sql.end({ timeout: 0 })));
  try {
    await Promise.all(full.map((sql) => sql`select 1`));
    const visitor = assert.rejects(connectPublicInitiativeReader(direct), /^Error: index_database_role_required$/);
    const jobs = Promise.all([connectProjectIndex(direct), connectPulseJob(directPulse, undefined)]);
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    await Promise.all([visitor, free()]);
    for (const job of await jobs) await job.close();
  } finally { await free(); }
});

integration("the daily refresh runs whole through the transaction pooler, beside public reads", async () => {
  const index = await connectProjectIndex(pooled);
  const reader = await connectPublicProjectReader(pooled);
  try {
    let reading = true;
    let reads = 0;
    const visitors = (async () => { while (reading) { await reader.load(); reads++; } })();
    const report = await refresh(index.store).finally(() => { reading = false; });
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

integration("a burst that takes every connection for two seconds holds the refresh up and does not end it", async () => {
  const index = await connectProjectIndex(pooled);
  let burst: Awaited<ReturnType<typeof everyConnection>> | undefined;
  let commits = 0;
  try {
    const before = pooler.refused;
    const report = await refresh({ ...index.store, commit: async (input) => {
      if (++commits === 5) burst = await everyConnection((tx) => tx`select pg_sleep(2)`);
      return index.store.commit(input);
    } });
    assert.equal(report.status, "complete");
    assert.ok(pooler.refused > before, "a commit was refused and run again");
  } finally { await burst?.close(); await index.close(); }
});

integration("with every connection in use a page answers 503 within three seconds, and 200 once one is free", async () => {
  const reader = await connectPublicInitiativeReader(pooled);
  const get = instance(reader);
  let free = () => {};
  const until = new Promise<void>((resolve) => { free = resolve; });
  const busy = await everyConnection(() => until);
  try {
    const asked = performance.now();
    const refused = await get(uris[0]!);
    assert.deepEqual([refused.status, refused.headers.get("cache-control"), await refused.json()],
      [503, "no-store", { error: "public_initiative_unavailable" }]);
    assert.ok(performance.now() - asked < 3_000);
    const retried = get(uris[0]!);
    setTimeout(free, 1_500);
    assert.equal((await retried).status, 200);
  } finally {
    free();
    await busy.close();
    await reader.close();
  }
});

/**
 * A function suspended just after it sends something `at` matches, as the database sees it: nothing more leaves
 * it, and its socket stays open whatever the client here does next.
 */
async function suspendedFunction(at: (sent: Buffer) => boolean) {
  const sockets: Socket[] = [];
  let suspended = false;
  let reached = () => {};
  const stopped = new Promise<void>((resolve) => { reached = resolve; });
  const server = createServer({ noDelay: true }, (client) => {
    const out = connect({ host: "127.0.0.1", port: pooler.port, noDelay: true });
    sockets.push(client, out);
    client.on("data", (sent: Buffer) => {
      if (suspended) return;
      out.write(sent);
      if (at(sent)) { suspended = true; reached(); }
    });
    out.on("data", (answer) => client.write(answer));
    client.on("close", () => { if (!suspended) out.destroy(); });
    out.on("close", () => client.destroy());
    for (const socket of [client, out]) socket.on("error", () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = new URL(pooled);
  url.port = String((server.address() as AddressInfo).port);
  const work = connectPublicInitiativeReader(url.href)
    .then((reader) => reader.load(uris[0]!).finally(() => reader.close())).catch(() => undefined);
  await stopped;
  return { async close() { for (const socket of sockets) socket.destroy(); server.close(); await work; } };
}

integration("functions suspended at any point of a read free every connection within six seconds", async () => {
  // Flush: the statement is described and waits for its parameters, so Postgres does not count it as idle.
  const flushed = (sent: Buffer) => sent.includes(Buffer.from([72, 0, 0, 0, 4]));
  const points = {
    "the transaction opened": (sent: Buffer) => sent.includes("begin read only"),
    "the role check, before its parameter": (sent: Buffer) => sent.includes("rolsuper") && flushed(sent),
    "the read, before its parameters": (sent: Buffer) => sent.includes("weave_public_support_listings") && flushed(sent),
  };
  for (const [point, at] of Object.entries(points)) {
    const functions: Awaited<ReturnType<typeof suspendedFunction>>[] = [];
    try {
      // One after another, so each finds a connection of its own to keep.
      while (functions.length < LIMIT) functions.push(await suspendedFunction(at));
      // What the last one sent may still be on its way to Postgres.
      const sent = performance.now();
      while (await inUse() < LIMIT && performance.now() - sent < 2_000) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(await inUse(), LIMIT, point);
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      assert.equal(await inUse(), 0, point);
      const reader = await connectPublicInitiativeReader(pooled);
      assert.equal((await instance(reader)(uris[0]!)).status, 200, point);
      await reader.close();
    } finally { await Promise.all(functions.map((each) => each.close())); }
  }
});

integration("a read's limits end with it, and a read left open gives its connection back", async () => {
  const first = indexDatabase(pooled), second = indexDatabase(pooled);
  const limits = (tx: postgres.ISql) => tx<{ statement: string; idle: string; whole: string; readonly: string }[]>`
    select current_setting('statement_timeout') as statement, current_setting('idle_in_transaction_session_timeout') as idle,
      current_setting('transaction_timeout') as whole,
      current_setting('transaction_read_only') as readonly`;
  try {
    const [inside] = await boundedRead(first, (tx) => limits(tx));
    assert.deepEqual({ ...inside }, { statement: "4s", idle: "4s", whole: "5s", readonly: "on" });
    // The pooler drops what a connection asks for, and the next client on it sees no trace of the read.
    const [outside] = await limits(second);
    assert.deepEqual({ ...outside }, { statement: "0", idle: "0", whole: "0", readonly: "off" });
    await assert.rejects(boundedRead(first, async (tx) => { await tx`select 1`; await new Promise((resolve) => setTimeout(resolve, 5_000)); }));
    assert.equal(await inUse(), 0);
  } finally { await Promise.all([first.end({ timeout: 1 }), second.end({ timeout: 1 })]); }
});
