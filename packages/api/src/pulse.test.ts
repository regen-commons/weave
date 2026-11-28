import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { AccountError } from "./account-provider.ts";
import { composePulse, type FindPulseFunds } from "./pulse-compose.ts";
import { parsePulseCommand, parsePulseLink, parsePulseLinkResult, parsePulseState, pulseAddress } from "./pulse-contract.ts";
import { createResendSender, renderConfirmation, renderPulse, type PulseMessage, type PulsePayload } from "./pulse-email.ts";
import { createPulseLinkHandler } from "./pulse-http.ts";
import { createPulseRunHandler, pulseMail, type PulseJobStore, type PulseMail } from "./pulse-run.ts";
import type { PulseSubscriptionStore } from "./pulse-store.ts";
import { createPulseSubscriptions } from "./pulse-subscriptions.ts";
import { accurateToken, addressDigestHex, isPulseToken, pulseTokenKey, randomPulseToken, tokenDigest, tokenDigestHex, unsubscribeToken } from "./pulse-tokens.ts";

// D50: a project's weekly update. Synthetic projects, records, addresses and keys only.
const origin = "https://weave.example.test";
const workspace = "30000000-0000-4000-8000-000000000001";
const subscription = "50000000-0000-4000-8000-000000000001";
const outbox = "60000000-0000-4000-8000-000000000001";
const user = "10000000-0000-4000-8000-000000000001";
const key = Buffer.alloc(32, 7);
const keySetting = key.toString("base64");
const env = {
  WEAVE_PULSE_ENABLED: "true", WEAVE_PULSE_TOKEN_KEY: keySetting, WEAVE_APP_ORIGIN: origin,
  WEAVE_RESEND_API_KEY: "re_fixture_key_123", WEAVE_PULSE_FROM: "Weave <updates@mail.example.test>",
  CRON_SECRET: "fixture-cron-secret-123", WEAVE_PULSE_DATABASE_URL: "postgres://pulse@localhost:5432/weave",
};

/** A sender that records what it would have sent. */
function recordingSender(answer: () => { ok: true; id: string } | { ok: false; code: "provider_rejected" | "provider_unavailable" | "invalid_recipient" } = () => ({ ok: true, id: "msg_1" })) {
  const sent: { to: string; message: PulseMessage; key: string }[] = [];
  return { sent, sender: { async send(to: string, message: PulseMessage, idempotencyKey: string) { sent.push({ to, message, key: idempotencyKey }); return answer(); } } };
}
function mailWith(sender: PulseMail["sender"]): PulseMail {
  const mail = pulseMail(env)!;
  return { ...mail, sender };
}

test("a token's digest is the SHA-256 of its text, as Platform stores it, and derived tokens are stable per purpose", () => {
  const token = randomPulseToken();
  assert.ok(isPulseToken(token));
  assert.equal(tokenDigestHex(token), createHash("sha256").update(Buffer.from(token, "utf8")).digest("hex"));
  assert.equal(tokenDigest(token).length, 32);
  assert.equal(unsubscribeToken(key, workspace, user, "pat@example.org"), unsubscribeToken(key, workspace, user, "pat@example.org"));
  assert.notEqual(unsubscribeToken(key, workspace, user, "pat@example.org"), unsubscribeToken(key, workspace, subscription, "pat@example.org"));
  assert.notEqual(unsubscribeToken(key, workspace, user, "pat@example.org"), unsubscribeToken(key, workspace, user, "new@example.org"),
    "a new address gets a new unsubscribe link");
  assert.match(addressDigestHex(key, "pat@example.org"), /^[0-9a-f]{64}$/u);
  assert.notEqual(addressDigestHex(key, "pat@example.org"), createHash("sha256").update("pat@example.org").digest("hex"), "the digest is keyed");
  assert.notEqual(accurateToken(key, subscription, "2026-11-30"), accurateToken(key, subscription, "2026-12-07"));
  assert.notEqual(unsubscribeToken(Buffer.alloc(32, 8), workspace, user, "pat@example.org"), unsubscribeToken(key, workspace, user, "pat@example.org"));
  for (const token of [accurateToken(key, subscription, "2026-11-30"), unsubscribeToken(key, workspace, user, "pat@example.org")]) assert.ok(isPulseToken(token));
  for (const bad of ["", "short", "a".repeat(44), "a".repeat(42) + "=", 7]) assert.equal(isPulseToken(bad), false);
  assert.equal(pulseTokenKey(Buffer.alloc(31).toString("base64")), null, "a key under 32 bytes is no key");
  assert.equal(pulseTokenKey(undefined), null);
  assert.equal(pulseTokenKey("not base64!"), null);
  assert.deepEqual(pulseTokenKey(keySetting), key);
});

test("a command takes exactly its own fields, and an address is checked and lower cased", () => {
  assert.deepEqual(parsePulseCommand({ action: "pulse_subscribe", workspaceId: workspace, email: " Pat@Example.ORG ", frequency: "weekly" }),
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "weekly" });
  assert.deepEqual(parsePulseCommand({ action: "pulse_state", workspaceId: workspace }), { action: "pulse_state", workspaceId: workspace });
  const refused = [
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org" },
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "daily" },
    { action: "pulse_subscribe", workspaceId: workspace, email: "not an address", frequency: "weekly" },
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "weekly", projectName: "extra" },
    { action: "pulse_state", workspaceId: "not-a-uuid" },
    { action: "pulse_state", workspaceId: workspace, email: "pat@example.org" },
    { action: "pulse_frequency", workspaceId: workspace },
    { action: "pulse_send", workspaceId: workspace },
  ];
  for (const value of refused) assert.throws(() => parsePulseCommand(value), JSON.stringify(value));
  for (const address of ["pat@example", "@example.org", "pat@", "pat @example.org", "pat@exa_mple.org", `${"a".repeat(65)}@example.org`, 4])
    assert.equal(pulseAddress(address), null, String(address));
});

test("Platform's answers are read strictly", () => {
  assert.deepEqual(parsePulseState({ status: "none", email: null, frequency: null, expiresAt: null, hasListings: true }),
    { status: "none", email: null, frequency: null, expiresAt: null, hasListings: true });
  assert.equal(parsePulseState({ status: "pending", email: "pat@example.org", frequency: "monthly", expiresAt: "2026-11-29T10:00:00+00:00",
    hasListings: true, sendConfirmation: true }).expiresAt, "2026-11-29T10:00:00.000Z");
  for (const value of [{ status: "pending", email: "pat@example.org", frequency: "weekly", expiresAt: null, hasListings: true },
    { status: "subscribed", email: null, frequency: "weekly", hasListings: true }, { status: "maybe", hasListings: true },
    { status: "none" }]) assert.throws(() => parsePulseState(value), JSON.stringify(value));
  assert.deepEqual(parsePulseLinkResult("accurate", { status: "confirmed", confirmed: 2, changed: 1 }), { status: "accurate", confirmed: 2, changed: 1 });
  assert.deepEqual(parsePulseLinkResult("confirm", { status: "confirmed", projectUri: "at://x", frequency: "weekly" }), { status: "confirmed", frequency: "weekly" });
  assert.throws(() => parsePulseLinkResult("unsubscribe", { status: "confirmed", frequency: "weekly" }));
  assert.throws(() => parsePulseLinkResult("confirm", { status: "unsubscribed" }));
  assert.throws(() => parsePulseLink({ action: "confirm", token: "short" }));
  assert.throws(() => parsePulseLink({ action: "delete", token: randomPulseToken() }));
});

test("the emails escape what records say, carry one-click unsubscribe and track nothing", () => {
  const payload: PulsePayload = {
    partners: [{ listingTitle: "Volunteers <b>now</b>", partnerName: "Ben's <script>alert(1)</script> library", title: "Weekend\nhelp",
      kind: "offer", terms: ["seed", "library"], url: `${origin}/initiatives?q=Ben` }],
    funds: [{ name: "A & B Fund: Seeds", deadline: "2026-12-10", url: `${origin}/funding/seeds` }],
    partnerKeys: [],
  };
  const message = renderPulse({ payload, unsubscribeUrl: `${origin}/updates/unsubscribe#t=u`, oneClickUrl: `${origin}/api/pulse?unsubscribe=u`,
    accurateUrl: `${origin}/updates/accurate#t=a`, settingsUrl: `${origin}/your-initiative` });
  assert.ok(!message.html.includes("<script>") && message.html.includes("&lt;script&gt;") && message.html.includes("A &amp; B Fund"));
  assert.ok(message.text.includes("Ben's <script>alert(1)</script> library offers Weekend help"), "the text part is plain, on one line");
  assert.deepEqual(message.headers, { "List-Unsubscribe": `<${origin}/api/pulse?unsubscribe=u>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  assert.ok(message.text.includes("Nothing is published or withdrawn") && message.text.includes("It is not eligibility"));
  const links = [...message.html.matchAll(/href="([^"]+)"/gu)].map(match => match[1]!);
  assert.ok(links.length > 0 && links.every(href => href.startsWith(origin)), "every link is Weave's own");
  assert.ok(!/<img|pixel|utm_/u.test(message.html), "nothing tracks opens or clicks");
  assert.ok(!/\u2014/u.test(message.text + message.html), "no em dash");
  const confirmation = renderConfirmation({ confirmUrl: `${origin}/updates/confirm#t=c`, frequency: "fortnightly" });
  assert.ok(confirmation.text.includes("every two weeks") && confirmation.text.includes(`${origin}/updates/confirm#t=c`));
  assert.ok(confirmation.text.includes("ignore this email"));
});

test("the sender sends one message with its idempotency key and says only whether it went", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let status = 200;
  let body: unknown = { id: "msg_abc" };
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  const sender = createResendSender({ apiKey: "re_fixture_key_123", from: "Weave <updates@mail.example.test>", fetch: fetcher });
  const message = renderConfirmation({ confirmUrl: `${origin}/updates/confirm#t=c`, frequency: "weekly" });
  assert.deepEqual(await sender.send("pat@example.org", message, "weave-pulse:1"), { ok: true, id: "msg_abc" });
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers["Idempotency-Key"], "weave-pulse:1");
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string).to, ["pat@example.org"]);
  for (const [code, expected] of [[422, "invalid_recipient"], [429, "provider_unavailable"], [500, "provider_unavailable"],
    [400, "provider_rejected"], [403, "provider_rejected"]] as const) {
    status = code;
    assert.deepEqual(await sender.send("pat@example.org", message, "k"), { ok: false, code: expected }, String(code));
  }
  status = 200; body = { id: "bad id with spaces" };
  assert.deepEqual(await sender.send("pat@example.org", message, "k"), { ok: false, code: "send_unknown" },
    "an answer with no readable ID may still have sent it");
  const failing = createResendSender({ apiKey: "re_fixture_key_123", from: "Weave <updates@mail.example.test>",
    fetch: (async () => { throw Error("offline"); }) as unknown as typeof fetch });
  assert.deepEqual(await failing.send("pat@example.org", message, "k"), { ok: false, code: "send_unknown" },
    "with no answer the message may have gone, so it is never sent again");
  for (const [apiKey, from] of [["", "Weave <a@b.test>"], ["re_fixture_key_123", "updates@mail.example.test"],
    ["re_fixture_key_123", "Weave <a@b.test>\nBcc: x@y.test"]]) assert.throws(() => createResendSender({ apiKey: apiKey!, from: from! }));
});

test("sending needs every setting: no key, an invalid origin or an invalid sender is no mail", () => {
  assert.ok(pulseMail(env));
  for (const change of [{ WEAVE_PULSE_ENABLED: "false" }, { WEAVE_PULSE_TOKEN_KEY: "" }, { WEAVE_APP_ORIGIN: "http://weave.example.test" },
    { WEAVE_APP_ORIGIN: `${origin}/path` }, { WEAVE_RESEND_API_KEY: "" }, { WEAVE_PULSE_FROM: "x" }])
    assert.equal(pulseMail({ ...env, ...change }), null, JSON.stringify(change));
  const mail = pulseMail(env)!;
  assert.equal(mail.confirmUrl("tok"), `${origin}/updates/confirm#t=tok`, "the token rides in the fragment, which no server receives");
  assert.equal(mail.oneClickUrl("tok"), `${origin}/api/pulse?unsubscribe=tok`);
});

// The listing search's payload for one published need, as in listing-matching.test.ts.
const anaProject = "at://did:plc:anaaaaaaaaaaaaaaaaaaaaaa/org.hypercerts.collection/3mlistingana1";
const benProject = "at://did:plc:benbbbbbbbbbbbbbbbbbbbbb/org.hypercerts.collection/3mlistingben1";
const ownNeed = "40000000-0000-4000-8000-000000000001";
const at = new Date(Date.now() - 60_000).toISOString().replace(/\.\d+Z$/u, ".000Z");
const listingUri = (project: string, rkey: string) => `at://${project.split("/")[2]}/com.regencommons.weave.supportListing/${rkey}`;
const listingRecord = (project: string, kind: "need" | "offer", title: string, extra: Record<string, unknown> = {}) => ({
  $type: "com.regencommons.weave.supportListing", projectUri: project, kind, title, capitalForms: ["social"], status: "open", createdAt: at, ...extra,
});
const shortlist = (candidates: { title: string; rkey: string }[]) => ({
  externalCoverage: { status: "bounded", corpusVersion: "certified-pilot:fixture:1", updatedAt: at },
  groups: [{
    listing: { kind: "need", entryId: ownNeed, uri: listingUri(anaProject, "3mlstaaaaaaaa"), cid: `b${"a".repeat(58)}`,
      record: listingRecord(anaProject, "need", "Volunteers for our seed library", { description: "Weekend sorting of donated seed", lenses: ["research"] }) },
    candidates: candidates.map(c => ({ kind: "offer", uri: listingUri(benProject, c.rkey), cid: `b${"d".repeat(58)}`, projectUri: benProject,
      projectName: "Ben's seed library", record: listingRecord(benProject, "offer", c.title) })),
    publicEvidence: [],
  }],
});
const inputs = (candidates: { title: string; rkey: string }[]) => ({
  workspaceId: workspace, listings: [{ kind: "need" as const, entryId: ownNeed, title: "Volunteers for our seed library" }],
  shortlist: shortlist(candidates),
});
const now = new Date("2026-11-30T07:00:00Z");
const fundsFrom = (funds: Awaited<ReturnType<FindPulseFunds>>): FindPulseFunds & { asked: [string, string[]][] } => {
  const asked: [string, string[]][] = [];
  return Object.assign(async (description: string, themes: string[]) => { asked.push([description, themes]); return funds; }, { asked });
};

test("an update names only new partners and funding closing within three weeks, and an empty week sends nothing", async () => {
  const seed = { title: "Weekend volunteers for a seed library", rkey: "3mlstdaaaaaaa" };
  const findFunds = fundsFrom([
    { fund: "Seed Fund", program: "Commons", deadline: "2026-12-10", weaveUrl: `${origin}/funding/seed` },
    { fund: "Later Fund", program: null, deadline: "2027-02-01", weaveUrl: `${origin}/funding/later` },
    { fund: "Rolling Fund", program: null, deadline: null, weaveUrl: `${origin}/funding/rolling` },
    { fund: "Past Fund", program: null, deadline: "2026-11-01", weaveUrl: `${origin}/funding/past` },
  ]);
  const first = await composePulse({ inputs: inputs([seed]), previousPartners: [], findFunds, origin, now });
  assert.equal(first.payload!.partners.length, 1);
  assert.deepEqual(first.payload!.partners[0]!.listingTitle, "Volunteers for our seed library");
  assert.equal(first.payload!.partners[0]!.kind, "offer");
  assert.deepEqual(first.payload!.funds, [{ name: "Seed Fund: Commons", deadline: "2026-12-10", url: `${origin}/funding/seed` }]);
  assert.deepEqual(first.payload!.partnerKeys, [`listing:${listingUri(benProject, seed.rkey)}`]);
  assert.match(findFunds.asked[0]![0], /Volunteers for our seed library\. Weekend sorting of donated seed/u, "the funding search reads the listings' own words");
  assert.deepEqual(findFunds.asked[0]![1], ["research"]);
  // Next week the same partner is not new, and with no funding closing the week is empty.
  const again = await composePulse({ inputs: inputs([seed]), previousPartners: first.payload!.partnerKeys, findFunds: fundsFrom([]), origin, now });
  assert.equal(again.payload, null);
  // Funding that cannot be read never stops the partners.
  const failing = await composePulse({ inputs: inputs([seed]), previousPartners: [], origin, now,
    findFunds: async () => { throw Error("catalog_unavailable"); } });
  assert.ok(failing.fundsUnavailable && failing.payload!.partners.length === 1 && failing.payload!.funds.length === 0);
});

/** A job store over arrays, as Platform's functions answer. */
function fakeJob(options: { due?: unknown[]; claim?: unknown[] } = {}) {
  const calls: string[] = [];
  let due = options.due ?? [];
  let claim = options.claim ?? [];
  const enqueued: { id: string; payload: PulsePayload | null; digest: Buffer | null }[] = [];
  const results: [string, string | null, string | null][] = [];
  const rekeyed: [string, string][] = [];
  const store: PulseJobStore = {
    async prune() { calls.push("prune"); return { pulses: 1, pending: 0, lapsed: 2 }; },
    async due() { calls.push("due"); const page = due; due = []; return page; },
    async inputs() { calls.push("inputs"); return { ...inputs([{ title: "Weekend volunteers for a seed library", rkey: "3mlstdaaaaaaa" }]), subscriptionId: subscription }; },
    async enqueue(id, payload, digest) {
      calls.push("enqueue"); enqueued.push({ id, payload, digest });
      return { status: payload ? "queued" : "empty" };
    },
    async claim() { calls.push("claim"); const page = claim; claim = []; return page; },
    async rekey(id, digest) { calls.push("rekey"); rekeyed.push([id, digest.toString("hex")]); return { status: "rekeyed" }; },
    async result(id, messageId, failure) { calls.push("result"); results.push([id, messageId, failure]); return { status: "recorded" }; },
    async close() { calls.push("close"); },
  };
  return { store, calls, enqueued, results, rekeyed };
}
const cron = (secret = env.CRON_SECRET) => new Request(`${origin}/api/pulse-run`, { headers: { authorization: `Bearer ${secret}` } });

test("the daily run refuses without its secret, and does nothing while the update is off", async () => {
  const job = fakeJob();
  const handler = (overrides: Record<string, string> = {}) => createPulseRunHandler({ env: { ...env, ...overrides }, connect: async () => job.store,
    findFunds: fundsFrom([]), mail: mailWith(recordingSender().sender), wait: async () => undefined, log: () => undefined });
  assert.equal((await handler()(cron("wrong-secret-0000000"))).status, 401);
  assert.equal((await handler()(new Request(`${origin}/api/pulse-run`))).status, 401);
  assert.equal((await handler()(new Request(`${origin}/api/pulse-run`, { method: "POST", headers: { authorization: `Bearer ${env.CRON_SECRET}` } }))).status, 405);
  assert.equal((await handler({ CRON_SECRET: "short" })(cron("short"))).status, 503);
  assert.deepEqual(job.calls, [], "nothing reached the database");
  const noLogin = await handler({ WEAVE_PULSE_ENABLED: "false", WEAVE_PULSE_DATABASE_URL: "" })(cron());
  assert.equal(noLogin.status, 503);
  assert.deepEqual(await noLogin.json(), { error: "pulse_disabled" });
  // With sending off, addresses are still deleted on time: the run prunes and does nothing else.
  const off = await handler({ WEAVE_PULSE_ENABLED: "false" })(cron());
  assert.equal(off.status, 200);
  assert.equal((await off.json() as { status: string }).status, "pruned");
  assert.deepEqual(job.calls, ["prune", "close"]);
});

test("the daily run prunes, composes what is due, sends what is queued and logs no address", async () => {
  const week = "2026-11-30";
  const job = fakeJob({
    due: [{ subscriptionId: subscription, workspaceId: workspace, frequency: "weekly", week, previousPartners: [] }],
    claim: [{ outboxId: outbox, subscriptionId: subscription, workspaceId: workspace, userId: user, week, email: "pat@example.org",
      unsubscribeTokenHash: tokenDigestHex(unsubscribeToken(key, workspace, user, "pat@example.org")),
      payload: { partners: [], funds: [{ name: "Seed Fund", deadline: "2026-12-10", url: `${origin}/funding/seed` }], partnerKeys: [], listings: [] } }],
  });
  const { sent, sender } = recordingSender();
  const lines: string[] = [];
  const response = await createPulseRunHandler({ env, connect: async () => job.store, findFunds: fundsFrom([]), mail: mailWith(sender),
    now: () => now.getTime(), wait: async () => undefined, log: line => lines.push(line) })(cron());
  assert.equal(response.status, 200);
  assert.deepEqual(job.calls, ["prune", "due", "inputs", "enqueue", "due", "claim", "result", "claim", "close"]);
  assert.equal(job.enqueued[0]!.digest!.toString("hex"), tokenDigestHex(accurateToken(key, subscription, week)),
    "Platform keeps the still-accurate link's digest only");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "pat@example.org");
  assert.equal(sent[0]!.key, `weave-pulse:${outbox}`);
  const unsubscribe = unsubscribeToken(key, workspace, user, "pat@example.org");
  assert.ok(!job.calls.includes("rekey"), "a current digest is left as it is");
  assert.ok(sent[0]!.message.text.includes(`${origin}/updates/unsubscribe#t=${unsubscribe}`));
  assert.equal(sent[0]!.message.headers["List-Unsubscribe"], `<${origin}/api/pulse?unsubscribe=${unsubscribe}>`);
  assert.ok(sent[0]!.message.text.includes(`${origin}/updates/accurate#t=${accurateToken(key, subscription, week)}`));
  assert.deepEqual(job.results, [[outbox, "msg_1", null]]);
  const body = await response.json() as Record<string, unknown>;
  assert.equal(body.composed, 1); assert.equal(body.sent, 1); assert.equal(body.pruned, 3);
  assert.ok(lines.length === 1 && !lines[0]!.includes("pat@example.org") && !lines[0]!.includes(unsubscribe), "the log names no address or token");
});

test("a send the provider refuses is recorded as failed, and a failed compose leaves the run going", async () => {
  const job = fakeJob({
    due: [{ subscriptionId: subscription, workspaceId: workspace, frequency: "weekly", week: "2026-11-30", previousPartners: [] }],
    claim: [{ outboxId: outbox, subscriptionId: subscription, workspaceId: workspace, userId: user, week: "2026-11-30", email: "bad@example.org",
      unsubscribeTokenHash: "0".repeat(64), payload: { partners: [], funds: [], partnerKeys: [] } }],
  });
  job.store.inputs = async () => ({ workspaceId: "someone-else", listings: [] });
  const { sender } = recordingSender(() => ({ ok: false, code: "invalid_recipient" }));
  const response = await createPulseRunHandler({ env, connect: async () => job.store, findFunds: fundsFrom([]), mail: mailWith(sender),
    wait: async () => undefined, log: () => undefined })(cron());
  const body = await response.json() as Record<string, unknown>;
  assert.equal(response.status, 200);
  assert.equal(body.failedCompose, 1);
  assert.equal(body.failedSend, 1);
  assert.deepEqual(job.results, [[outbox, null, "invalid_recipient"]]);
  assert.ok(!job.calls.includes("enqueue"), "inputs for another workspace are never queued");
  assert.deepEqual(job.rekeyed, [[subscription, tokenDigestHex(unsubscribeToken(key, workspace, user, "bad@example.org"))]],
    "after a change of key, the digest of the link this email carries is stored before it is sent");
});

test("a pulse that cannot be drawn is recorded and the run goes on", async () => {
  const job = fakeJob({ claim: [
    { outboxId: outbox, subscriptionId: subscription, workspaceId: workspace, userId: user, week: "2026-11-30", email: "pat@example.org",
      unsubscribeTokenHash: tokenDigestHex(unsubscribeToken(key, workspace, user, "pat@example.org")),
      payload: { partners: [{ listingTitle: null }], funds: [], partnerKeys: [] } },
    { outboxId: "60000000-0000-4000-8000-000000000002", subscriptionId: subscription, workspaceId: workspace, userId: user,
      week: "2026-11-30", email: "pat@example.org", unsubscribeTokenHash: tokenDigestHex(unsubscribeToken(key, workspace, user, "pat@example.org")),
      payload: { partners: [], funds: [], partnerKeys: [] } },
  ] });
  const { sent, sender } = recordingSender();
  const response = await createPulseRunHandler({ env, connect: async () => job.store, findFunds: fundsFrom([]), mail: mailWith(sender),
    wait: async () => undefined, log: () => undefined })(cron());
  assert.equal(response.status, 200);
  assert.deepEqual(job.results, [[outbox, null, "render_failed"], ["60000000-0000-4000-8000-000000000002", "msg_1", null]]);
  assert.equal(sent.length, 1);
});

/** The workspace runtime's pulse functions, recording what reaches them. */
function fakeSubscriptions(answer: Record<string, unknown>, target: Record<string, unknown>) {
  const commands: { action: string; role: string | null; data: Record<string, unknown> }[] = [];
  const absences: string[] = [];
  const store: PulseSubscriptionStore = {
    async target() { return target; },
    async command(_actor, _id, role, action, data) { commands.push({ action, role, data }); return answer; },
    async absent(_actor, id) { absences.push(id); return null; },
    async link() { return { status: "not_found" }; },
  };
  return { store, commands, absences };
}
const actor = { userId: user, sessionId: "20000000-0000-4000-8000-000000000001", did: "did:plc:anaaaaaaaaaaaaaaaaaaaaaa" };
const personal = { projectUri: anaProject, repositoryDid: "did:plc:anaaaaaaaaaaaaaaaaaaaaaa", groupDid: null };
const groupProject = "at://did:plc:groupggggggggggggggggggg/org.hypercerts.collection/3mlistinggrp1";
const group = { projectUri: groupProject, repositoryDid: "did:plc:groupggggggggggggggggggg", groupDid: "did:plc:groupggggggggggggggggggg" };
const pending = { status: "pending", email: "pat@example.org", frequency: "weekly", expiresAt: "2026-12-01T07:00:00Z", hasListings: true };
const membership = (role: "owner" | "admin" | "member" | null) => ({ async getMembership() { return { ok: true as const, value: role }; } });

test("subscribing sends one confirmation, whose token Platform knows only by its digest", async () => {
  const { store, commands } = fakeSubscriptions({ ...pending, sendConfirmation: true }, personal);
  const { sent, sender } = recordingSender();
  const state = await createPulseSubscriptions(membership(null), store, mailWith(sender))(actor,
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "weekly" });
  assert.equal(state.status, "pending");
  assert.ok(!("sendConfirmation" in state));
  assert.equal(commands[0]!.role, null);
  const data = commands[0]!.data;
  assert.equal(data.unsubscribeTokenHash, tokenDigestHex(unsubscribeToken(key, workspace, user, "pat@example.org")));
  assert.equal(data.addressDigest, addressDigestHex(key, "pat@example.org"));
  assert.ok(!JSON.stringify(data).replace(/"email":"[^"]+"/u, "").includes("pat@example.org"), "only the email field carries the address");
  assert.equal(sent.length, 1);
  const token = /#t=([A-Za-z0-9_-]{43})/u.exec(sent[0]!.message.text)![1]!;
  assert.equal(data.confirmTokenHash, tokenDigestHex(token));
  assert.ok(!JSON.stringify(data).includes(token), "the token itself never reaches Platform");
});

test("only someone who can publish subscribes: another DID or a group non-member is refused before Platform", async () => {
  const { store, commands } = fakeSubscriptions(pending, personal);
  const subscribe = { action: "pulse_subscribe" as const, workspaceId: workspace, email: "pat@example.org", frequency: "weekly" as const };
  const mail = mailWith(recordingSender().sender);
  await assert.rejects(createPulseSubscriptions(membership(null), store, mail)({ ...actor, did: "did:plc:otherooooooooooooooooooo" }, subscribe),
    (error: unknown) => error instanceof AccountError && error.status === 403);
  const groupStore = fakeSubscriptions(pending, group);
  await assert.rejects(createPulseSubscriptions(membership(null), groupStore.store, mail)(actor, subscribe),
    (error: unknown) => error instanceof AccountError && error.code === "workspace_access_required");
  assert.equal(commands.length + groupStore.commands.length, 0);
  assert.deepEqual(groupStore.absences, [workspace], "someone Certified says has left loses the grant, as publishing does");
  // A member's live Certified role reaches Platform, which checks the grant.
  await createPulseSubscriptions(membership("member"), groupStore.store, mail)(actor, subscribe);
  assert.equal(groupStore.commands[0]!.role, "member");
  // With sending off, no new address is taken, but a subscription can still be seen and ended.
  await assert.rejects(createPulseSubscriptions(membership(null), store, null)(actor, subscribe),
    (error: unknown) => error instanceof AccountError && error.code === "pulse_unavailable");
  assert.equal(commands.length, 0);
  const seen = await createPulseSubscriptions(membership(null), fakeSubscriptions({ status: "subscribed", email: "pat@example.org",
    frequency: "weekly", expiresAt: null, hasListings: true }, personal).store, null)(actor, { action: "pulse_state", workspaceId: workspace });
  assert.equal(seen.paused, true);
  const ended = await createPulseSubscriptions(membership(null), fakeSubscriptions({ status: "none", hasListings: true }, personal).store, null)(
    actor, { action: "pulse_unsubscribe", workspaceId: workspace });
  assert.equal(ended.status, "none");
});

test("a confirmation that cannot be sent says so; the same confirmed address sends nothing; unsubscribing needs no authority", async () => {
  const failing = fakeSubscriptions({ ...pending, sendConfirmation: true }, personal);
  await assert.rejects(createPulseSubscriptions(membership(null), failing.store, mailWith(recordingSender(() => ({ ok: false, code: "provider_unavailable" })).sender))(
    actor, { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "weekly" }),
  (error: unknown) => error instanceof AccountError && error.code === "pulse_email_unavailable");
  const same = fakeSubscriptions({ status: "subscribed", email: "pat@example.org", frequency: "monthly", expiresAt: null, hasListings: true,
    sendConfirmation: false }, personal);
  const quiet = recordingSender();
  assert.equal((await createPulseSubscriptions(membership(null), same.store, mailWith(quiet.sender))(actor,
    { action: "pulse_subscribe", workspaceId: workspace, email: "pat@example.org", frequency: "monthly" })).status, "subscribed");
  assert.equal(quiet.sent.length, 0);
  let targeted = false;
  const leaving = fakeSubscriptions({ status: "none", hasListings: true }, personal);
  leaving.store.target = async () => { targeted = true; return personal; };
  assert.equal((await createPulseSubscriptions(membership(null), leaving.store, mailWith(quiet.sender))({ ...actor, did: "did:plc:otherooooooooooooooooooo" },
    { action: "pulse_unsubscribe", workspaceId: workspace })).status, "none");
  assert.equal(targeted, false, "ending one's own subscription checks no authority");
});

test("the link endpoint takes Weave's own JSON or a mail client's one-click POST, and nothing else", async () => {
  const followed: [string, string][] = [];
  const answers: Record<string, unknown> = { confirm: { status: "confirmed", frequency: "weekly" }, unsubscribe: { status: "unsubscribed" },
    accurate: { status: "confirmed", confirmed: 2, changed: 0 } };
  const handler = createPulseLinkHandler({ origin, follow: async (action, digest) => { followed.push([action, digest.toString("hex")]); return answers[action]; } });
  const token = randomPulseToken();
  const json = (body: unknown, headers: Record<string, string> = { origin, "content-type": "application/json" }) =>
    handler(new Request(`${origin}/api/pulse`, { method: "POST", headers, body: JSON.stringify(body) }));
  assert.deepEqual(await (await json({ action: "confirm", token })).json(), { status: "confirmed", frequency: "weekly" });
  assert.deepEqual(await (await json({ action: "accurate", token })).json(), { status: "accurate", confirmed: 2, changed: 0 });
  assert.deepEqual(followed[0], ["confirm", tokenDigestHex(token)], "only the digest is followed");
  assert.equal((await json({ action: "confirm", token }, { "content-type": "application/json" })).status, 403, "Weave's pages send their origin");
  assert.equal((await json({ action: "confirm", token }, { origin: "https://elsewhere.test", "content-type": "application/json" })).status, 403);
  assert.equal((await json({ action: "confirm", token }, { origin, "content-type": "text/plain" })).status, 415);
  assert.equal((await json({ action: "confirm", token: "short" })).status, 400);
  assert.equal((await handler(new Request(`${origin}/api/pulse?unsubscribe=${token}`))).status, 405, "a fetched link does nothing");
  const oneClick = (url: string, body = "List-Unsubscribe=One-Click", type = "application/x-www-form-urlencoded") =>
    handler(new Request(url, { method: "POST", headers: { "content-type": type }, body }));
  const before = followed.length;
  assert.deepEqual(await (await oneClick(`${origin}/api/pulse?unsubscribe=${token}`)).json(), { status: "unsubscribed" });
  assert.deepEqual(followed[before], ["unsubscribe", tokenDigestHex(token)]);
  const multipart = "--b\r\nContent-Disposition: form-data; name=\"List-Unsubscribe\"\r\n\r\nOne-Click\r\n--b--\r\n";
  assert.deepEqual(await (await oneClick(`${origin}/api/pulse?unsubscribe=${token}`, multipart, "multipart/form-data; boundary=b")).json(),
    { status: "unsubscribed" }, "a mail client's multipart one-click works too");
  assert.equal((await oneClick(`${origin}/api/pulse?unsubscribe=${token}`, "something else")).status, 400);
  assert.equal((await oneClick(`${origin}/api/pulse?unsubscribe=${token}&confirm=1`)).status, 400);
  assert.equal((await oneClick(`${origin}/api/pulse?unsubscribe=short`)).status, 400);
  assert.equal((await oneClick(`${origin}/api/pulse?unsubscribe=${token}`, "List-Unsubscribe=One-Click", "application/json")).status, 400);
  assert.equal(followed.length, before + 2, "no refused request reached Platform");
  const off = createPulseLinkHandler({ origin, follow: null });
  assert.equal((await off(new Request(`${origin}/api/pulse`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ action: "unsubscribe", token }) }))).status, 503);
  const odd = createPulseLinkHandler({ origin, follow: async () => ({ status: "subscribed", email: "someone@example.org" }) });
  const leaked = await odd(new Request(`${origin}/api/pulse`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ action: "unsubscribe", token }) }));
  assert.equal(leaked.status, 503);
  assert.ok(!(await leaked.text()).includes("someone@example.org"), "an unexpected answer is never passed on");
});
