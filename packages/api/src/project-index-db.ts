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

/** Logging in and checking the role take longer than this only when the database or its pooler has stopped answering. */
const CONNECT_TIMEOUT_MS = 5_000;
/** How long a refused connection is tried again, so a visitor gets an answer or a 503 soon. */
const RETRY_FOR_MS = 2_000;

/**
 * Runs work again for up to two seconds when Postgres has no connection left for the login (SQLSTATE 53300).
 * It refuses the connection before any statement runs, so nothing is done twice, and a slot is free as soon as
 * another transaction ends. A transaction pooler passes that refusal on when more transactions run at once
 * than the login's limit. Every other error, a lost connection included, is thrown at once.
 */
export async function retryRefused<T>(run: () => PromiseLike<T>): Promise<T> {
  const deadline = performance.now() + RETRY_FOR_MS;
  for (let wait = 50; ; wait *= 2) {
    try {
      return await run();
    } catch (error) {
      const pause = wait * (0.5 + Math.random() / 2);
      if (!(error instanceof postgres.PostgresError) || error.code !== "53300" || performance.now() + pause > deadline)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/**
 * One read-only transaction for a visitor. Its limits are set inside it because Supabase's pooler drops the
 * ones a connection asks for. The second limit ends a transaction whose function was suspended midway, so it
 * cannot keep a database connection.
 */
export function publicRead<T>(sql: postgres.Sql, read: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return retryRefused(() => sql.begin("read only", async (tx) => {
    await tx`select set_config('statement_timeout', '4s', true), set_config('idle_in_transaction_session_timeout', '4s', true)`;
    return read(tx);
  }) as Promise<T>);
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
    idle_timeout: 5,
    connection: { statement_timeout: 5000, lock_timeout: 2500 },
    onnotice: () => undefined,
  });
}

/** Connects as a job's login, after checking that it holds that job's role and nothing else. */
export async function connectRestrictedIndexDatabase(url: string, role: JobRole, options: IndexDatabaseOptions = {}) {
  const sql = indexDatabase(url, options);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("timeout")), CONNECT_TIMEOUT_MS); });
  try {
    const [check] = await Promise.race([late, retryRefused(() => sql<{ permitted: boolean }[]>`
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
    `)]);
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
