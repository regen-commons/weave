import assert from "node:assert/strict";
import test from "node:test";
import { MAX_USAGE_BYTES, USAGE_ROUTES, parseUsageReport } from "./usage-contract.ts";
import { createApiObserver, createUsageHandler, postHogCapture, postHogFailures, type ApiFailure } from "./usage.ts";

const origin = "https://weave.example";
const attempt = "d6b05316-22a9-4f55-aa1d-26898d3fc4bf";
const timestamp = Date.now();
const body = JSON.stringify(["sign-in-started", attempt, timestamp]);
function post(data: string, headers: Record<string, string> = {}) {
  return new Request(`${origin}/api/usage`, {
    method: "POST", body: data,
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
  });
}

test("usage accepts one allowlisted attempt step and drops extra data, cross-origin posts and GPC requests", async () => {
  const captured: unknown[] = [];
  const handle = createUsageHandler(async event => { captured.push(event); });
  assert.equal((await handle(post(body))).status, 204);
  assert.equal((await handle(post(JSON.stringify(["sign-in-started", attempt, timestamp, "private words"])))).status, 400);
  assert.equal((await handle(post(JSON.stringify(["sign-in-started", "some-account", timestamp])))).status, 400);
  assert.equal((await handle(post(JSON.stringify(["$autocapture", attempt, timestamp])))).status, 400);
  assert.equal((await handle(post(body, { Origin: "https://another.example" }))).status, 403);
  assert.equal((await handle(post(body, { "Sec-GPC": "1" }))).status, 204);
  assert.equal((await handle(post(JSON.stringify("x".repeat(MAX_USAGE_BYTES + 1))))).status, 400);
  assert.deepEqual(captured, [{ kind: "attempt", event: "sign-in-started", attempt, timestamp }]);
});

test("PostHog receives only the fixed event, random attempt ID and timing with profiling and GeoIP off", async () => {
  const requests: Request[] = [];
  const capture = postHogCapture("https://eu.i.posthog.com", "synthetic-project-token", async (url, init) => {
    requests.push(new Request(url, init));
    return new Response(null, { status: 200 });
  });
  const handle = createUsageHandler(capture);
  assert.equal((await handle(post(body, {
    Cookie: "private=secret", Referer: "https://weave.example/?q=private", "X-Forwarded-For": "192.0.2.1",
    "User-Agent": "private browser",
  }))).status, 204);
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request!.url, "https://eu.i.posthog.com/i/v0/e/");
  assert.deepEqual([...request!.headers.entries()], [["content-type", "application/json"]]);
  assert.deepEqual(await request!.json(), {
    api_key: "synthetic-project-token", event: "weave-sign-in-started", distinct_id: attempt,
    timestamp: new Date(timestamp).toISOString(),
    properties: { $process_person_profile: false, $geoip_disable: true },
  });
});

test("usage limits a burst and keeps capture errors out of responses", async () => {
  const handle = createUsageHandler(async () => { throw new Error("private upstream error"); });
  for (let i = 0; i < 40; i++) {
    const response = await handle(post(body));
    assert.equal(response.status, 503);
    assert.equal(await response.text(), "");
  }
  assert.equal((await handle(post(body))).status, 429);
  assert.equal((await createUsageHandler(null)(post(body))).status, 204);
});

const frames = [["index-B3x9.js", 1, 4821, "qe"], ["index-B3x9.js", 1, 900, ""]];
const errorReport = ["client-error", attempt, timestamp, "funding", "TypeError", false, frames];

test("visit reports carry only an allowlisted route name, and errors only a type and Weave's own frames", () => {
  const visit = parseUsageReport(["page-viewed", attempt, timestamp, "opportunity"], timestamp);
  assert.deepEqual(visit, { kind: "visit", event: "page-viewed", attempt, timestamp, route: "opportunity" });
  for (const bad of [
    ["page-viewed", attempt, timestamp],
    ["page-viewed", attempt, timestamp, "/funding/local-nlnet"],
    ["page-viewed", attempt, timestamp, "funding", "extra"],
    ["sign-in-started", attempt, timestamp, "funding"],
    ["client-error", attempt, timestamp, "funding", "TypeError: cannot read 'private words'", false, frames],
    ["client-error", attempt, timestamp, "funding", "TypeError", false, [["https://other.example/x.js", 1, 1, ""]]],
    ["client-error", attempt, timestamp, "funding", "TypeError", false, [["index.js?q=private", 1, 1, ""]]],
    ["client-error", attempt, timestamp, "funding", "TypeError", false, [["index.js", 1, 1, "private words"]]],
    ["client-error", attempt, timestamp, "funding", "TypeError", false, Array(11).fill(frames[0])],
    ["client-error", attempt, timestamp, "funding", "TypeError", "no", frames],
  ]) assert.equal(parseUsageReport(bad, timestamp), null, JSON.stringify(bad));
  assert.equal(parseUsageReport(errorReport, timestamp)?.kind, "client-error");
  assert.ok(JSON.stringify(errorReport).length < MAX_USAGE_BYTES);
  assert.ok(USAGE_ROUTES.includes("opportunity"));
});

test("PostHog receives page views with their route and browser errors as anonymous exceptions without a message", async () => {
  const bodies: unknown[] = [];
  const capture = postHogCapture("https://eu.i.posthog.com", "synthetic-project-token", async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 200 });
  });
  const handle = createUsageHandler(capture);
  assert.equal((await handle(post(JSON.stringify(["page-viewed", attempt, timestamp, "funding"])))).status, 204);
  assert.equal((await handle(post(JSON.stringify(errorReport)))).status, 204);
  assert.deepEqual(bodies[0], {
    api_key: "synthetic-project-token", event: "weave-page-viewed", distinct_id: attempt,
    timestamp: new Date(timestamp).toISOString(),
    properties: { $process_person_profile: false, $geoip_disable: true, route: "funding" },
  });
  assert.deepEqual(bodies[1], {
    api_key: "synthetic-project-token", event: "$exception", distinct_id: attempt,
    timestamp: new Date(timestamp).toISOString(),
    properties: {
      $process_person_profile: false, $geoip_disable: true, route: "funding", $exception_level: "error",
      $exception_list: [{
        type: "TypeError", value: "Message not collected", mechanism: { handled: false, synthetic: false },
        stacktrace: { type: "raw", frames: [
          { platform: "web:javascript", filename: "index-B3x9.js", abs_path: `${origin}/assets/index-B3x9.js`,
            function: "?", lineno: 1, colno: 900, in_app: true },
          { platform: "web:javascript", filename: "index-B3x9.js", abs_path: `${origin}/assets/index-B3x9.js`,
            function: "qe", lineno: 1, colno: 4821, in_app: true },
        ] },
      }],
    },
  });
});

test("the API observer reports exceptions and 5xx by route and type only, and never changes the response", async () => {
  const failures: ApiFailure[] = [];
  const observe = createApiObserver([
    async (failure) => { failures.push(failure); },
    async () => { throw new Error("sink down"); },
  ]);
  assert.equal((await observe("account", async () => new Response(null, { status: 200 }))()).status, 200);
  assert.equal((await observe("account", async () => new Response(null, { status: 503 }))()).status, 503);
  const thrown = new RangeError("private words");
  await assert.rejects(async () => { await observe("sign-in", async (): Promise<Response> => { throw thrown; })(); },
    (error: unknown) => error === thrown);
  assert.deepEqual(failures, [
    { endpoint: "account", outcome: "server-error", status: 503, errorType: null },
    { endpoint: "sign-in", outcome: "exception", status: null, errorType: "RangeError" },
  ]);
  const handler = async () => new Response(null);
  assert.equal(createApiObserver([])("account", handler), handler);
});

test("PostHog receives each API failure under a fresh random ID with no request details", async () => {
  const bodies: Record<string, unknown>[] = [];
  const sink = postHogFailures("https://eu.i.posthog.com", "synthetic-project-token", async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(null, { status: 200 });
  });
  await sink({ endpoint: "account", outcome: "exception", status: null, errorType: "TypeError" });
  await sink({ endpoint: "account", outcome: "server-error", status: 502, errorType: null });
  assert.notEqual(bodies[0]!.distinct_id, bodies[1]!.distinct_id);
  assert.equal(bodies[0]!.event, "weave-api-failure");
  assert.deepEqual(bodies[0]!.properties, {
    $process_person_profile: false, $geoip_disable: true,
    endpoint: "account", outcome: "exception", status: null, error_type: "TypeError",
  });
});
