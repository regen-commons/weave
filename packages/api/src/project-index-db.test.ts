import assert from "node:assert/strict";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { test, type TestContext } from "node:test";
import postgres from "postgres";
import { boundedRead, connectRestrictedIndexDatabase, indexDatabase, indexDatabaseOptions, JOB, retryRefused, VISITOR } from "./project-index-db.ts";
import { connectProjectIndex, createProjectIndexStore } from "./project-index-postgres.ts";
import { connectPublicInitiativeReader, createPublicInitiativeReader } from "./public-initiative-store.ts";
import { createPublicProjectReader } from "./public-projects-store.ts";
import { connectPulseJob } from "./pulse-store.ts";

const host = "aws-0-us-east-1.pooler.supabase.com";
const hosted = `postgres://fixture.project:local%40only@${host}:5432/postgres`;

test("the index login moves to the transaction pooler only when asked, with its login and certificate check kept", async () => {
  const pooled = indexDatabase(hosted, { ca: "fixture-ca", poolMode: "supabase-transaction" });
  const trusted = indexDatabase(hosted.replace(":5432/", ":6543/"), { poolMode: "supabase-transaction" });
  const unset = indexDatabase(hosted, { ca: "fixture-ca" });
  const local = indexDatabase("postgres://fixture@127.0.0.1:55445/weave_index_pool_test");
  try {
    assert.deepEqual([pooled.options.host, pooled.options.port], [[host], [6543]]);
    assert.deepEqual([pooled.options.user, pooled.options.pass, pooled.options.database], ["fixture.project", "local@only", "postgres"]);
    assert.deepEqual(pooled.options.ssl, { rejectUnauthorized: true, ca: "fixture-ca", servername: host });
    assert.deepEqual([pooled.options.max, pooled.options.max_pipeline, pooled.options.prepare, pooled.options.backoff], [1, 1, false, 0.25]);
    assert.deepEqual([trusted.options.port, trusted.options.ssl], [[6543], "verify-full"]);
    assert.deepEqual([unset.options.host, unset.options.port, unset.options.pass], [[host], [5432], "local@only"]);
    assert.deepEqual([local.options.port, local.options.ssl], [[55445], false]);
  } finally { await Promise.all([pooled, trusted, unset, local].map((sql) => sql.end({ timeout: 1 }))); }
});

test("a password stored without its URL encoding is read the same in either mode", async () => {
  const address = `postgres://fixture.project:100%^sure@${host}:5432/postgres`;
  const clients = [indexDatabase(address), indexDatabase(address, { poolMode: "supabase-transaction" })];
  try {
    assert.deepEqual(clients.map(({ options }) => [options.port, options.pass]), [[[5432], "100%^sure"], [[6543], "100%^sure"]]);
  } finally { await Promise.all(clients.map((sql) => sql.end({ timeout: 1 }))); }
});

test("one place reads the index login's settings", () => {
  assert.deepEqual(indexDatabaseOptions({ WEAVE_DATABASE_CA_PEM: "fixture-ca", WEAVE_INDEX_DATABASE_POOL_MODE: "supabase-transaction",
    WEAVE_PROJECT_DATABASE_POOL_MODE: "ignored" }), { ca: "fixture-ca", poolMode: "supabase-transaction" });
  assert.deepEqual(indexDatabaseOptions({ WEAVE_PROJECT_DATABASE_POOL_MODE: "supabase-transaction" }), { ca: undefined, poolMode: undefined });
});

test("a pooler mode the address cannot have fails before anything connects", async () => {
  for (const url of ["postgres://fixture@127.0.0.1:5432/postgres", "postgres://fixture@db.fixture.supabase.co:5432/postgres",
    "postgres://fixture@pooler.supabase.com.example.test:5432/postgres", hosted.replace(":5432/", ":6432/")])
    await assert.rejects(connectRestrictedIndexDatabase(url, "weave_index_job", VISITOR, { poolMode: "supabase-transaction" }), /^Error: invalid_transaction_pooler$/);
  for (const poolMode of ["", "transaction", "session"])
    await assert.rejects(connectRestrictedIndexDatabase(hosted, "weave_index_job", VISITOR, { poolMode }), /^Error: invalid_database_pool_mode$/);
  await assert.rejects(connectRestrictedIndexDatabase(`${hosted}?sslmode=disable`, "weave_index_job", VISITOR, { poolMode: "supabase-transaction" }),
    /^Error: invalid_index_database_url$/);
});

const refusal = () => Object.assign(new postgres.PostgresError("too many connections for role"), { code: "53300" });

test("work refused a connection is run again for the time given, and nothing else is", async () => {
  let runs = 0;
  assert.equal(await retryRefused(async () => { if (++runs < 3) throw refusal(); return "read"; }, 5_000), "read");
  assert.equal(runs, 3);
  for (const error of [Object.assign(new postgres.PostgresError("canceled"), { code: "57014" }),
    Object.assign(Error("lost"), { code: "CONNECTION_CLOSED" }), Object.assign(Error("not from Postgres"), { code: "53300" })]) {
    runs = 0;
    await assert.rejects(retryRefused(async () => { runs++; throw error; }, 5_000), (thrown) => thrown === error);
    assert.equal(runs, 1);
  }
  runs = 0;
  const started = performance.now();
  await assert.rejects(retryRefused(async () => { runs++; throw refusal(); }, 600), { code: "53300" });
  // It uses the whole time, so a connection freed late in it still counts. Timers may fire a moment early.
  assert.ok(runs > 3 && performance.now() - started > 590, `${runs} runs`);
});

/** A client whose every query and transaction is refused a connection the first time it is tried. */
function refusedOnce() {
  let tries = 0;
  const answer = <T>(value: T) => { if (++tries % 2) throw refusal(); return value; };
  // Like the driver's, a query runs only when it is awaited: a fragment inside another query never does.
  const query = () => ({ then: (done: (rows: unknown[]) => void, failed: (error: unknown) => void) => {
    Promise.resolve().then(() => answer([])).then(done, failed);
  } });
  const lease = Object.assign(async () => [], { unsafe: async () => [], release: () => undefined });
  return Object.assign(query, { begin: async () => answer("kept"), reserve: async () => answer(lease) }) as unknown as postgres.Sql;
}

test("every public read and every step of the refresh is run again when it is refused a connection", async () => {
  const store = createProjectIndexStore(refusedOnce());
  assert.deepEqual(await store.state(), { generation: 0, projects: [] });
  assert.equal(await store.hasEmbedding!("at://fixture", "hash", "model"), false);
  assert.equal(await store.open({ generation: 1, permissions: [] } as unknown as Parameters<typeof store.open>[0], "hash"), "kept");
  assert.equal(await store.commit({ read: { status: "missing" } } as unknown as Parameters<typeof store.commit>[0]), "kept");
  assert.deepEqual(await createPublicProjectReader(refusedOnce()).load(), { cards: [], checkpoint: null });
  assert.equal(await createPublicInitiativeReader(refusedOnce()).load("at://fixture"), null);
});

/** A loopback server that accepts every login and hands each thing sent after it to `answer`. */
async function database(t: TestContext, answer: (socket: Socket, sent: Buffer) => void) {
  const sockets = new Set<Socket>();
  const seen = { logins: 0 };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    let loggedIn = false;
    socket.on("data", (sent: Buffer) => {
      if (loggedIn) return answer(socket, sent);
      loggedIn = true;
      seen.logins++;
      socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  return { seen, url: `postgres://fixture@127.0.0.1:${(server.address() as AddressInfo).port}/postgres` };
}
/** What a pooler sends when Postgres has no connection left for the login. */
const full = Buffer.from("SFATAL\0VFATAL\0C53300\0Mtoo many connections for role \"fixture\"\0\0");
const refuse = (socket: Socket) => {
  const head = Buffer.alloc(5);
  head[0] = 69;
  head.writeUInt32BE(4 + full.length, 1);
  socket.end(Buffer.concat([head, full]));
};

/** An answer with no rows, to anything. */
const done = Buffer.concat([Buffer.from([67, 0, 0, 0, 13]), Buffer.from("SELECT 0\0"), Buffer.from([90, 0, 0, 0, 5, 73])]);
const limits = ["begin read only", "set local statement_timeout", "set local idle_in_transaction_session_timeout", "set local transaction_timeout"];

test("a public read is tried again through the driver, and its first message carries every limit", { timeout: 10_000 }, async (t) => {
  const opened: string[] = [];
  let refusals = 3;
  const { seen, url } = await database(t, (socket, sent) => {
    if (refusals-- > 0) return refuse(socket);
    if (sent.includes("begin")) opened.push(sent.toString());
    socket.write(done);
  });
  const sql = indexDatabase(url);
  t.after(() => sql.end({ timeout: 1 }));
  assert.equal(await boundedRead(sql, async () => "read"), "read");
  assert.ok(seen.logins > 3, `${seen.logins} logins`);
  // A function suspended after this message has sent everything that frees its connection.
  assert.equal(opened.length, 1);
  for (const part of limits) assert.ok(opened[0]!.includes(part), part);
  // The client has one connection, so a read that kept it, failed or not, would leave the next one waiting.
  await assert.rejects(boundedRead(sql, async () => { throw Error("fixture"); }), /^Error: fixture$/);
  assert.equal(await boundedRead(sql, async () => "next"), "next");
});

test("the role check at connect opens with the same limits", { timeout: 10_000 }, async (t) => {
  const sent: string[] = [];
  const { url } = await database(t, (socket, message) => { sent.push(message.toString()); socket.write(done); });
  await assert.rejects(connectRestrictedIndexDatabase(url, "weave_index_job", { connectMs: 1_000, refusedMs: 200 }), /^Error: index_database_role_required$/);
  const check = sent.findIndex((message) => message.includes("rolsuper"));
  assert.ok(check > 0 && limits.every((part) => sent[check - 1]!.includes(part)), "the message before the check sets the limits");
});

test("both daily jobs are still trying when a visitor has given up", { timeout: 15_000 }, async (t) => {
  let full = true;
  const { url } = await database(t, (socket) => full ? refuse(socket) : socket.write(done));
  let waiting = 2;
  const jobs = [connectProjectIndex(url), connectPulseJob(url, undefined)]
    .map((job) => assert.rejects(job, /^Error: index_database_role_required$/).finally(() => { waiting--; }));
  await assert.rejects(connectPublicInitiativeReader(url), /^Error: index_database_role_required$/);
  // A job with only a visitor's patience would stop within moments of the visitor.
  await new Promise((resolve) => setTimeout(resolve, 750));
  assert.equal(waiting, 2);
  // Let in, they fail at once: this server has no role to show them.
  full = false;
  await Promise.all(jobs);
});

test("a login at its limit is tried again, then fails", { timeout: 10_000 }, async (t) => {
  const { seen, url } = await database(t, refuse);
  const started = performance.now();
  await assert.rejects(connectRestrictedIndexDatabase(url, "weave_index_job", { connectMs: 8_000, refusedMs: 500 }), /^Error: index_database_role_required$/);
  assert.ok(seen.logins > 3, `${seen.logins} logins`);
  assert.ok(performance.now() - started < 7_000);
});

test("a database that stops answering fails the connection instead of holding the request", { timeout: 10_000 }, async (t) => {
  const { url } = await database(t, () => undefined);
  const started = performance.now();
  await assert.rejects(connectRestrictedIndexDatabase(url, "weave_index_job", { connectMs: 300, refusedMs: 200 }), /^Error: index_database_role_required$/);
  assert.ok(performance.now() - started < 8_000);
});

test("a daily job waits far longer than a visitor, and less than its function has left", () => {
  assert.ok(JOB.connectMs >= 4 * VISITOR.connectMs && JOB.refusedMs >= 4 * VISITOR.refusedMs);
  // A job stops starting work at 240 of its 300 seconds. A step begun then may run twice, if its data is refused.
  assert.ok(240_000 + 2 * JOB.refusedMs < 300_000);
});

test("both public endpoints take the pooler mode, and one their address cannot have answers 503 without connecting", async (t) => {
  const { seen, url } = await database(t, refuse);
  const settings = { WEAVE_PUBLIC_PROJECTS_ENABLED: "true", WEAVE_INDEX_DATABASE_URL: url, WEAVE_INDEX_DATABASE_POOL_MODE: "supabase-transaction" };
  const before = Object.keys(settings).map((key) => [key, process.env[key]] as const);
  t.after(() => { for (const [key, value] of before) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, settings);
  const [{ GET: initiative }, { GET: list }] = await Promise.all([import("./public-initiative.ts"), import("./public-projects.ts")]);
  const uri = "at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/org.hypercerts.collection/3m6bq4seedlib";
  const unavailable = async () => {
    for (const [response, error] of [
      [await initiative(new Request(`https://weave.example/api/public-initiative?uri=${encodeURIComponent(uri)}`)), "public_initiative_unavailable"],
      [await list(new Request("https://weave.example/api/public-projects")), "public_projects_unavailable"],
    ] as const) {
      assert.deepEqual([response.status, response.headers.get("cache-control"), await response.json()], [503, "no-store", { error }]);
    }
  };
  await unavailable();
  assert.equal(seen.logins, 0);
  // The same address without the mode does connect, and a login at its limit answers the same 503.
  delete process.env.WEAVE_INDEX_DATABASE_POOL_MODE;
  await unavailable();
  assert.ok(seen.logins > 0);
});
