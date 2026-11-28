import { createHash, timingSafeEqual } from "node:crypto";
import { record, uuid } from "./account-contract.ts";
import { composePulse, type FindPulseFunds, type PulseInputs } from "./pulse-compose.ts";
import { createResendSender, renderPulse, type PulsePayload, type PulseSender } from "./pulse-email.ts";
import { accurateToken, pulseTokenKey, tokenDigest, tokenDigestHex, unsubscribeToken } from "./pulse-tokens.ts";

/**
 * The weekly update's daily run (D50), on Vercel Cron with `Authorization: Bearer $CRON_SECRET`. It prunes what
 * the update no longer needs, composes the updates that are due from public data, and sends what is queued,
 * each with a lease so a crash or a retry never sends twice. Pruning needs only the job's database login, so
 * addresses are still deleted on time while sending is off; composing and sending also need
 * WEAVE_PULSE_ENABLED=true and every mail setting. The response and the one log line carry counts and codes,
 * never an address, a token or project text.
 */
const RUN_BUDGET_MS = 240_000;
/** Resend's default limit is two requests a second. */
const SEND_SPACING_MS = 600;

export interface PulseJobStore {
  prune(): Promise<unknown>;
  due(limit: number): Promise<unknown>;
  inputs(subscriptionId: string): Promise<unknown>;
  enqueue(subscriptionId: string, payload: PulsePayload | null, accurateDigest: Buffer | null): Promise<unknown>;
  claim(limit: number): Promise<unknown>;
  /** Stores the digest of the unsubscribe token the run now derives, after a change of key. */
  rekey(subscriptionId: string, digest: Buffer): Promise<unknown>;
  result(outboxId: string, messageId: string | null, failure: string | null): Promise<unknown>;
  close(): Promise<void>;
}

/** What sending a weekly update needs, from the environment, or null when any of it is missing or invalid. */
export function pulseMail(env: Record<string, string | undefined>, fetcher?: typeof fetch) {
  if (env.WEAVE_PULSE_ENABLED !== "true") return null;
  const key = pulseTokenKey(env.WEAVE_PULSE_TOKEN_KEY);
  const origin = env.WEAVE_APP_ORIGIN;
  if (!key || !origin || !URL.canParse(origin) || new URL(origin).origin !== origin) return null;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  if (new URL(origin).protocol !== "https:" && !local) return null;
  let sender: PulseSender;
  try { sender = createResendSender({ apiKey: env.WEAVE_RESEND_API_KEY ?? "", from: env.WEAVE_PULSE_FROM ?? "", fetch: fetcher }); }
  catch { return null; }
  return {
    key, origin, sender,
    confirmUrl: (token: string) => `${origin}/updates/confirm#t=${token}`,
    unsubscribeUrl: (token: string) => `${origin}/updates/unsubscribe#t=${token}`,
    oneClickUrl: (token: string) => `${origin}/api/pulse?${new URLSearchParams({ unsubscribe: token })}`,
    accurateUrl: (token: string) => `${origin}/updates/accurate#t=${token}`,
    settingsUrl: `${origin}/your-initiative`,
  };
}
export type PulseMail = NonNullable<ReturnType<typeof pulseMail>>;

const digest = (value: string) => createHash("sha256").update(value).digest();
const authorized = (header: string | null, secret: string) => timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
const respond = (status: number, body: unknown) => Response.json(body, { status, headers: {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(status === 405 ? { Allow: "GET" } : {}),
} });
const WEEK = /^\d{4}-\d{2}-\d{2}$/u;

function dueList(value: unknown) {
  if (!Array.isArray(value)) throw Error("invalid_pulse_due");
  return value.map(item => {
    const v = record(item);
    if (!uuid(v.subscriptionId) || !uuid(v.workspaceId) || typeof v.week !== "string" || !WEEK.test(v.week) ||
        !Array.isArray(v.previousPartners)) throw Error("invalid_pulse_due");
    return { subscriptionId: v.subscriptionId, workspaceId: v.workspaceId, week: v.week,
      previousPartners: v.previousPartners.filter((key): key is string => typeof key === "string") };
  });
}
function inputsOf(value: unknown, workspaceId: string): PulseInputs {
  const v = record(value);
  if (v.workspaceId !== workspaceId || !Array.isArray(v.listings)) throw Error("invalid_pulse_inputs");
  const listings = v.listings.map(item => {
    const l = record(item);
    if ((l.kind !== "need" && l.kind !== "offer") || !uuid(l.entryId)) throw Error("invalid_pulse_inputs");
    return { kind: l.kind as "need" | "offer", entryId: l.entryId, title: typeof l.title === "string" ? l.title.slice(0, 140) : "" };
  });
  return { workspaceId, listings, shortlist: v.shortlist };
}
function claimedList(value: unknown) {
  if (!Array.isArray(value)) throw Error("invalid_pulse_claim");
  return value.map(item => {
    const v = record(item), p = record(v.payload);
    if (!uuid(v.outboxId) || !uuid(v.subscriptionId) || !uuid(v.workspaceId) || !uuid(v.userId) || typeof v.week !== "string" ||
        !WEEK.test(v.week) || typeof v.email !== "string" || typeof v.unsubscribeTokenHash !== "string" ||
        !/^[0-9a-f]{64}$/u.test(v.unsubscribeTokenHash) || !Array.isArray(p.partners) || !Array.isArray(p.funds))
      throw Error("invalid_pulse_claim");
    return { outboxId: v.outboxId, subscriptionId: v.subscriptionId, workspaceId: v.workspaceId, userId: v.userId, week: v.week,
      email: v.email, unsubscribeTokenHash: v.unsubscribeTokenHash,
      payload: { partners: p.partners, funds: p.funds, partnerKeys: [] } as PulsePayload };
  });
}

export function createPulseRunHandler(options: {
  env: Record<string, string | undefined>;
  connect(url: string, ca: string | undefined): Promise<PulseJobStore>;
  findFunds?: FindPulseFunds;
  mail?: PulseMail | null;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}) {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const log = options.log ?? ((line: string) => console.log(line));
  return async (request: Request): Promise<Response> => {
    if (request.method !== "GET") return respond(405, { error: "method_not_allowed" });
    const { env } = options;
    const secret = env.CRON_SECRET;
    if (!secret || secret.length < 16) return respond(503, { error: "pulse_run_unavailable" });
    if (!authorized(request.headers.get("authorization"), secret)) return respond(401, { error: "unauthorized" });
    const url = env.WEAVE_PULSE_DATABASE_URL;
    // With no job login nothing can have been stored, so there is nothing to prune either.
    if (!url) return respond(503, { error: env.WEAVE_PULSE_ENABLED === "true" ? "pulse_run_unavailable" : "pulse_disabled" });
    const mail = env.WEAVE_PULSE_ENABLED !== "true" ? null : options.mail === undefined ? pulseMail(env) : options.mail;
    const findFunds = options.findFunds;

    const started = now();
    const counts = { composed: 0, empty: 0, failedCompose: 0, fundsUnavailable: 0, sent: 0, failedSend: 0, pruned: 0 };
    let store: PulseJobStore | undefined;
    try {
      store = await options.connect(url, env.WEAVE_DATABASE_CA_PEM);
      const pruned = record(await store.prune());
      counts.pruned = ["pulses", "pending", "lapsed"].reduce((sum, key) => sum + (Number.isInteger(pruned[key]) ? pruned[key] as number : 0), 0);
      if (!mail || !findFunds) {
        const result = { status: "pruned", ...counts, durationMs: Math.round(now() - started) };
        log(JSON.stringify({ event: "pulse_run", ...result }));
        return respond(200, result);
      }
      // Compose what is due, a page at a time. A subscription that fails to compose is left due for tomorrow.
      composing: while (now() - started < RUN_BUDGET_MS / 2) {
        const due = dueList(await store.due(50));
        if (!due.length) break;
        let progressed = false;
        for (const item of due) {
          if (now() - started >= RUN_BUDGET_MS / 2) break composing;
          try {
            const inputs = inputsOf(await store.inputs(item.subscriptionId), item.workspaceId);
            const { payload, fundsUnavailable } = await composePulse({ inputs, previousPartners: item.previousPartners, findFunds,
              origin: mail.origin, now: new Date(now()) });
            if (fundsUnavailable) counts.fundsUnavailable++;
            const accurate = payload ? tokenDigest(accurateToken(mail.key, item.subscriptionId, item.week)) : null;
            const queued = record(await store.enqueue(item.subscriptionId, payload, accurate));
            if (queued.status === "queued" || queued.status === "exists") { counts.composed++; progressed = true; }
            else if (queued.status === "empty") { counts.empty++; progressed = true; }
          } catch {
            counts.failedCompose++;
          }
        }
        if (!progressed) break;
      }
      // Send what is queued, including retries of earlier failures.
      sending: while (now() - started < RUN_BUDGET_MS) {
        const claimed = claimedList(await store.claim(25));
        if (!claimed.length) break;
        for (const item of claimed) {
          if (now() - started >= RUN_BUDGET_MS) break sending;
          let message;
          try {
            const unsubscribe = unsubscribeToken(mail.key, item.workspaceId, item.userId, item.email);
            // After a change of key the stored digest is an old link's: store this one, so the email's link works.
            if (tokenDigestHex(unsubscribe) !== item.unsubscribeTokenHash)
              await store.rekey(item.subscriptionId, tokenDigest(unsubscribe));
            message = renderPulse({ payload: item.payload, unsubscribeUrl: mail.unsubscribeUrl(unsubscribe),
              oneClickUrl: mail.oneClickUrl(unsubscribe), accurateUrl: mail.accurateUrl(accurateToken(mail.key, item.subscriptionId, item.week)),
              settingsUrl: mail.settingsUrl });
          } catch {
            await store.result(item.outboxId, null, "render_failed");
            counts.failedSend++;
            continue;
          }
          const sent = await mail.sender.send(item.email, message, `weave-pulse:${item.outboxId}`);
          await store.result(item.outboxId, sent.ok ? sent.id : null, sent.ok ? null : sent.code);
          if (sent.ok) counts.sent++; else counts.failedSend++;
          await wait(SEND_SPACING_MS);
        }
      }
      const result = { status: "complete", ...counts, durationMs: Math.round(now() - started) };
      log(JSON.stringify({ event: "pulse_run", ...result }));
      return respond(200, result);
    } catch {
      log(JSON.stringify({ event: "pulse_run", status: "failed", ...counts, durationMs: Math.round(now() - started) }));
      return respond(503, { error: "pulse_run_failed" });
    } finally {
      await store?.close().catch(() => undefined);
    }
  };
}
