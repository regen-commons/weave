import postgres from "postgres";
import { applyPoolMode } from "./database-pool-mode.ts";

/** The pulse job (D50) connects the same way, with its own role. */
type JobRole = "weave_index_job" | "weave_pulse_job";

/** How a hosted connection is made: the certificate authority it trusts, and the pooler mode if one is chosen. */
export type IndexDatabaseOptions = { ca?: string; poolMode?: string };
/**
 * The settings for every use of the index login (WEAVE_INDEX_DATABASE_URL): the public reads, the daily refresh
 * and the operator's script. They share one connection limit, so they change pooler mode together.
 */
export const indexDatabaseOptions = (env: Record<string, string | undefined>): IndexDatabaseOptions =>
  ({ ca: env.WEAVE_DATABASE_CA_PEM, poolMode: env.WEAVE_INDEX_DATABASE_POOL_MODE });

/** How long a caller waits to log in, and for a connection while the login's are all in use. */
export type Patience = { connectMs: number; refusedMs: number };
/** Someone is waiting for a page, so these leave time to answer 503. */
export const VISITOR: Patience = { connectMs: 5_000, refusedMs: 2_000 };
/**
 * A daily job that gives up loses its day. Visitors' reads free a connection within five seconds, and this still
 * ends well inside the minute between a job's own budget and its function's limit.
 */
export const JOB: Patience = { connectMs: 20_000, refusedMs: 20_000 };

/**
 * Runs work again for `forMs` when Postgres has no connection left for the login (SQLSTATE 53300). It refuses
 * the connection before any statement runs, so nothing is done twice, and a slot is free as soon as another
 * transaction ends. A transaction pooler passes that refusal on when more transactions run at once than the
 * login's limit. Every other error, a lost connection included, is thrown at once.
 */
export async function retryRefused<T>(run: () => PromiseLike<T>, forMs: number): Promise<T> {
  const deadline = performance.now() + forMs;
  for (let pause = 50; ; pause = Math.min(pause * 2, 250)) {
    try {
      return await run();
    } catch (error) {
      const left = deadline - performance.now();
      if (!(error instanceof postgres.PostgresError) || error.code !== "53300" || left <= 0) throw error;
      // The last pause ends at the deadline, so the whole time is used.
      await new Promise((resolve) => setTimeout(resolve, Math.min(pause * (0.5 + Math.random() / 2), left)));
    }
  }
}

const OPEN_READ = "begin read only; set local statement_timeout = '4s'; "
  + "set local idle_in_transaction_session_timeout = '4s'; set local transaction_timeout = '5s'";

/**
 * One read-only transaction that keeps a database connection for five seconds at most, even when the function that
 * opened it is suspended. Vercel can suspend a function between any two messages it sends, and Supabase's
 * pooler drops the limits a connection asks for. So the limits travel in the message that opens the transaction,
 * and the last one, new in Postgres 17, also ends a statement still waiting for its parameters. No limit of
 * Postgres's acts while it is blocked sending an answer too big for the buffers on the way; there the pooler's own
 * limit on sending ends it.
 */
export function boundedRead<T>(sql: postgres.Sql, read: (tx: postgres.ISql) => PromiseLike<T>, refusedMs = VISITOR.refusedMs): Promise<T> {
  return retryRefused(async () => {
    const connection = await sql.reserve();
    try {
      await connection.unsafe(OPEN_READ);
      const result = await read(connection);
      await connection.unsafe("commit");
      return result;
    } catch (error) {
      // A connection that was refused or cut off has nothing to roll back.
      await connection.unsafe("rollback").catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  }, refusedMs);
}

/**
 * The client for the isolated index job and the public project and initiative reads. Hosted connections verify
 * the server certificate: against `ca` when given (the app's WEAVE_DATABASE_CA_PEM), otherwise against Node's
 * trust store. Statements are neither prepared nor pipelined, so the same login works through Supabase's
 * session or transaction pooler. `idle_timeout` is a timer in this process: it does not fire in a suspended
 * function, so only transaction mode frees the database connection there.
 */
export function indexDatabase(url: string, options: IndexDatabaseOptions = {}) {
  const endpoint = new URL(url);
  if (!["postgres:", "postgresql:"].includes(endpoint.protocol) || endpoint.search)
    throw Error("invalid_index_database_url");
  applyPoolMode(endpoint, options.poolMode);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  return postgres(url, {
    // Only the port comes from the parsed address: a URL rewrites a password stored without its encoding.
    port: endpoint.port ? Number(endpoint.port) : undefined,
    max: 1,
    max_pipeline: 1,
    prepare: false,
    ssl: local ? false : options.ca
      ? { rejectUnauthorized: true, ca: options.ca, servername: endpoint.hostname }
      : "verify-full",
    connect_timeout: 5,
    // A session pooler refuses a full login while connecting, where the driver tries again by itself. Its own pauses
    // grow to ten seconds and more, which would use up a job's wait between two tries.
    backoff: 0.25,
    idle_timeout: 5,
    connection: { statement_timeout: 5000, lock_timeout: 2500 },
    onnotice: () => undefined,
  });
}

/** Connects as a job's login, after checking that it holds that job's role and nothing else. */
export async function connectRestrictedIndexDatabase(url: string, role: JobRole, patience: Patience, options: IndexDatabaseOptions = {}) {
  const sql = indexDatabase(url, options);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("timeout")), patience.connectMs); });
  try {
    const [check] = await Promise.race([late, boundedRead(sql, (tx) => tx<{ permitted: boolean }[]>`
      select not r.rolsuper and not r.rolbypassrls and not r.rolcreatedb and not r.rolcreaterole
        and not r.rolreplication and pg_has_role(r.oid, job.oid, 'USAGE')
        and not exists (
          select 1 from pg_catalog.pg_roles other
          where other.oid <> r.oid and other.oid <> job.oid
            and pg_has_role(r.oid, other.oid, 'MEMBER')
        ) as permitted
      from pg_catalog.pg_roles r
      join pg_catalog.pg_roles job on job.rolname = ${role}
      where r.rolname = current_user
    `, patience.refusedMs)]);
    if (!check?.permitted) throw Error("index_database_role_required");
  } catch {
    await sql.end({ timeout: 1 });
    throw Error("index_database_role_required");
  } finally {
    clearTimeout(timer);
  }
  return sql;
}

/**
 * The one rule for which indexed projects the public list shows, for a source row aliased `s`: listed at
 * the last complete traversal, unexpired, read within seven days and with current evidence to show. The
 * signed-in evidence snapshot applies the same conditions.
 */
export const shownProject = (sql: postgres.ISql) => sql`
  s.status = 'indexed' and s.permission_until > now() and s.fetched_at >= now() - interval '7 days'
  and exists (
    select 1 from private.weave_project_index_evidence shown_evidence
    where shown_evidence.project_uri = s.project_uri and shown_evidence.evidence->>'projectUri' = s.project_uri
      and shown_evidence.evidence->>'cid' = s.cid
  )`;
