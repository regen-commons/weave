import postgres from "postgres";
import { callerAddress, createRateLimiter } from "./mcp-limit.ts";
import { MAX_USAGE_BYTES, parseUsageReport, usageErrorType, type UsageReport } from "./usage-contract.ts";

const burst = { limit: 40, windowMs: 60_000 };
const capacity = { limit: 300, windowMs: 60_000 };
type Capture = (report: UsageReport, origin: string) => Promise<void>;

function response(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

/** Bodies hold one short report (usage-contract.ts). Bound the stream even when Content-Length is missing. */
async function readEvent(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 1000);
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += part.value.byteLength;
      if (bytes > MAX_USAGE_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(part.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export function createUsageHandler(capture: Capture | null, limiter = createRateLimiter()) {
  return async function POST(request: Request): Promise<Response> {
    if (!capture) return response(204);
    if (request.headers.get("sec-gpc") === "1") return response(204);
    if (request.headers.get("origin") !== new URL(request.url).origin) return response(403);
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return response(415);
    if (!limiter.caller(callerAddress(request), burst).ok || !limiter.ceiling("usage", capacity).ok)
      return response(429);
    const report = parseUsageReport(await readEvent(request));
    if (!report) return response(400);
    try {
      await capture(report, new URL(request.url).origin);
      return response(204);
    } catch {
      return response(503);
    }
  };
}

function usageDatabase(env: NodeJS.ProcessEnv) {
  if (env.VERCEL_ENV !== "production" || !env.WEAVE_OBSERVABILITY_DATABASE_URL) return null;
  const database = new URL(env.WEAVE_OBSERVABILITY_DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(database.protocol) ||
      database.searchParams.has("ssl") || database.searchParams.has("sslmode"))
    throw Error("invalid_observability_database_configuration");
  return postgres(String(database), {
    ssl: { rejectUnauthorized: true, ca: env.WEAVE_OBSERVABILITY_DATABASE_CA_PEM, servername: database.hostname },
    max: 1, prepare: false, connect_timeout: 2, idle_timeout: 15, onnotice: () => {},
  });
}

const database = (() => {
  try {
    return usageDatabase(process.env);
  } catch {
    // A bad monitoring configuration must not stop account or API requests.
    console.warn("invalid_observability_database_configuration");
    return null;
  }
})();
type PostHogHost = "https://us.i.posthog.com" | "https://eu.i.posthog.com";
/** Every event is anonymous: no person profile and no location lookup, whatever the project's settings. */
const anonymous = { $process_person_profile: false, $geoip_disable: true } as const;

function postHogSender(host: PostHogHost, token: string, fetcher: typeof fetch) {
  return async (event: string, distinctId: string, timestamp: number, properties: Record<string, unknown>) => {
    const result = await fetcher(`${host}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
      body: JSON.stringify({
        api_key: token,
        event,
        distinct_id: distinctId,
        timestamp: new Date(timestamp).toISOString(),
        properties: { ...anonymous, ...properties },
      }),
    });
    try {
      if (!result.ok) throw Error("usage_capture_unavailable");
    } finally {
      await result.body?.cancel();
    }
  };
}

/**
 * A browser error as PostHog error tracking reads it. The type and Weave's own minified frames group
 * it into an issue; the message is never sent, because it can hold words a person typed.
 */
function exceptionProperties(report: Extract<UsageReport, { kind: "client-error" }>, origin: string) {
  return {
    route: report.route,
    $exception_level: "error",
    $exception_list: [{
      type: report.errorType,
      value: "Message not collected",
      mechanism: { handled: report.handled, synthetic: false },
      stacktrace: {
        type: "raw",
        // Oldest call first, as PostHog orders frames; the report lists the failing frame first.
        frames: [...report.frames].reverse().map(([file, line, column, fn]) => ({
          platform: "web:javascript", filename: file, abs_path: `${origin}/assets/${file}`,
          function: fn || "?", lineno: line, colno: column, in_app: true,
        })),
      },
    }],
  };
}

/** The browser's cookies, URL, IP and user agent never enter this upstream request. */
export function postHogCapture(host: PostHogHost, token: string, fetcher: typeof fetch = fetch): Capture {
  const send = postHogSender(host, token, fetcher);
  return async (report, origin) => {
    if (report.kind === "attempt") return send(`weave-${report.event}`, report.attempt, report.timestamp, {});
    if (report.kind === "visit")
      return send(`weave-${report.event}`, report.attempt, report.timestamp, { route: report.route });
    return send("$exception", report.attempt, report.timestamp, exceptionProperties(report, origin));
  };
}

function postHogSettings(env: NodeJS.ProcessEnv): { host: PostHogHost; token: string } | null {
  const host = env.WEAVE_POSTHOG_HOST;
  const token = env.WEAVE_POSTHOG_PROJECT_TOKEN;
  return env.VERCEL_ENV === "production" && token &&
    (host === "https://us.i.posthog.com" || host === "https://eu.i.posthog.com") ? { host, token } : null;
}

const postHog = postHogSettings(process.env);
export const POST = createUsageHandler(postHog ? postHogCapture(postHog.host, postHog.token) : null);

/** An API route that threw or answered 5xx. Only the route category, the status and the error's type. */
export type ApiFailure = {
  endpoint: string;
  outcome: "exception" | "server-error";
  status: number | null;
  errorType: string | null;
};
export type FailureSink = (failure: ApiFailure) => Promise<void>;

/** Sends each API failure to PostHog under a new random ID, so failures never link to a person or to each other. */
export function postHogFailures(host: PostHogHost, token: string, fetcher: typeof fetch = fetch): FailureSink {
  const send = postHogSender(host, token, fetcher);
  return (failure) => send("weave-api-failure", crypto.randomUUID(), Date.now(), {
    endpoint: failure.endpoint, outcome: failure.outcome, status: failure.status, error_type: failure.errorType,
  });
}

/** Adds one to the minute's failure count for the route, which the GitHub production monitor reads. */
function databaseFailures(sql: NonNullable<typeof database>): FailureSink {
  return async ({ endpoint }) => { await sql`select weave.count_api_failure(${endpoint})`; };
}

/**
 * Wraps a handler so each exception or 5xx reaches every configured sink, while the response or
 * exception goes back unchanged. Sinks get half a second between them, and their errors stay here.
 */
export function createApiObserver(sinks: readonly FailureSink[], limiter = createRateLimiter()) {
  return function observeApi<Args extends unknown[]>(
    endpoint: string, handler: (...args: Args) => Response | Promise<Response>,
  ) {
    if (!sinks.length) return handler;
    const record = async (failure: ApiFailure) => {
      if (!limiter.ceiling("api-errors", capacity).ok) return;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled(sinks.map(async (sink) => sink(failure))),
          new Promise<void>(resolve => { timeout = setTimeout(resolve, 500); }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    };
    return async (...args: Args): Promise<Response> => {
      let result: Response;
      try {
        result = await handler(...args);
      } catch (error) {
        const errorType = error instanceof Error ? usageErrorType(error.name) : "NonError";
        await record({ endpoint, outcome: "exception", status: null, errorType });
        throw error;
      }
      if (result.status >= 500) await record({ endpoint, outcome: "server-error", status: result.status, errorType: null });
      return result;
    };
  };
}

/** Counts and reports application 5xx and exceptions in production. */
export const observeApi = createApiObserver([
  ...(database ? [databaseFailures(database)] : []),
  ...(postHog ? [postHogFailures(postHog.host, postHog.token)] : []),
]);
