// GET /api/fill says whether cloud fill is on, and its limits.
// POST /api/fill sorts one person's words into an initiative's fields, or into need and offer
// cards, and answers with the proposal.
//
// A person who agrees to a notice that names the provider can have their words sorted by
// Cloudflare Workers AI (the owner's decision of 14 December 2026, D35 for structuring). The
// words and the answer go only through the provider and are never stored or logged. Anyone who
// has not agreed keeps the keyword rules on their device.
//
// It needs no sign-in, because describing an initiative comes before one. Every real provider
// call needs a reservation against the connection's quota and Weave's shared daily quota, the
// same reservation cloud speech makes, so the two share one allowance.
import { CLOUD_FILL, FillRequestError, parseFillRequest, type FillFailure, type FillRequest, type FillStatus } from "./fill-contract.ts";
import { checkedFill } from "./fill-checks.ts";
import { createCloudflareFill, createSyntheticFill, FillError, type FillProvider } from "./fill-provider.ts";
import { configuredSpeechQuota, type SpeechQuota } from "./transcribe-quota.ts";

/** Reads at most `limit` bytes of a request body, and gives up on one that arrives too slowly. */
async function boundedText(request: Request, limit: number, timeoutMs: number): Promise<string> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) throw new FillError(413, "words_too_long");
  const reader = request.body?.getReader();
  if (!reader) throw new FillError(400, "words_empty");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel();
  }, timeoutMs);
  try {
    while (true) {
      const result = await reader.read();
      if (timedOut) throw new FillError(408, "request_timeout");
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > limit) {
        void reader.cancel();
        throw new FillError(413, "words_too_long");
      }
      chunks.push(result.value);
    }
  } catch (error) {
    if (error instanceof FillError) throw error;
    throw new FillError(timedOut ? 408 : 400, timedOut ? "request_timeout" : "invalid_request");
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  if (!bytes) throw new FillError(400, "words_empty");
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(joined);
  } catch {
    throw new FillError(400, "invalid_request");
  }
}

export function createFillHandlers({
  provider,
  quota,
  maxBytes = CLOUD_FILL.maxBytes,
  uploadTimeoutMs = 10000,
}: {
  /** null: cloud fill is off or not configured. */
  provider: FillProvider | null;
  quota: SpeechQuota | null;
  maxBytes?: number;
  /** How long the words may take to arrive. The quota and provider waits keep the total inside the function's limit. */
  uploadTimeoutMs?: number;
}) {
  const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
  const refuse = (error: unknown) => {
    const known = error instanceof FillError ? error : new FillError(502, "fill_failed");
    return answer(known.status, { error: known.code satisfies FillFailure }, {
      ...(known.status === 405 ? { Allow: "GET, POST" } : {}),
      ...(known.retryAt === undefined ? {} : { "Retry-After": new Date(known.retryAt).toUTCString() }),
    });
  };
  return {
    GET(): Response {
      return answer(200, { enabled: provider !== null && quota !== null, maxCharacters: CLOUD_FILL.maxCharacters, maxBytes } satisfies FillStatus);
    },
    async POST(request: Request): Promise<Response> {
      try {
        if (request.method !== "POST") throw new FillError(405, "method_not_allowed");
        // Only the app's own page may send words: another site's script cannot set this origin.
        if (request.headers.get("origin") !== new URL(request.url).origin) throw new FillError(403, "origin_required");
        // Its own agreement. A request that carries only cloud speech's agreement is refused.
        if (request.headers.get(CLOUD_FILL.agreementHeader) !== CLOUD_FILL.agreement) throw new FillError(403, "agreement_required");
        const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
        if (type !== "application/json") throw new FillError(415, "json_required");
        // Checked before the body is read, so a browser is told at once and sends nothing more.
        if (!provider || !quota) throw new FillError(503, "fill_unavailable");
        const text = await boundedText(request, maxBytes, uploadTimeoutMs);
        let fill: FillRequest;
        try {
          fill = parseFillRequest(JSON.parse(text) as unknown);
        } catch (error) {
          if (error instanceof FillRequestError) throw new FillError(error.code === "words_too_long" ? 413 : 400, error.code);
          throw new FillError(400, "invalid_request");
        }
        request.signal.throwIfAborted();
        const reservation = await quota(request).catch(() => {
          throw new FillError(503, "fill_unavailable");
        });
        if (!reservation.allowed) {
          const code = reservation.limit === "caller" ? "fill_caller_limited" : "fill_limit_reached";
          throw new FillError(429, code, reservation.retryAt);
        }
        // Keep the reservation even if the call fails or is cancelled. It may already have cost work.
        request.signal.throwIfAborted();
        const output = await provider.fill(fill, { signal: request.signal });
        return answer(200, checkedFill(fill, output));
      } catch (error) {
        return refuse(error);
      }
    },
  };
}

/**
 * The provider this deployment is configured for, or null. A missing or malformed setting leaves
 * cloud fill off and says nothing about why. It has its own switch, so cloud speech can stay on
 * while fill is off. The synthetic provider answers local runs only: never where VERCEL is set,
 * as on every deployment, and never in a production build.
 */
function usesFillFixture(env: NodeJS.ProcessEnv): boolean {
  return env.WEAVE_CLOUD_FILL_FIXTURE === "true" && !env.VERCEL && env.NODE_ENV !== "production";
}

export function configuredFill(env: NodeJS.ProcessEnv = process.env): FillProvider | null {
  if (usesFillFixture(env)) return createSyntheticFill();
  if (env.WEAVE_CLOUD_FILL_ENABLED !== "true") return null;
  const accountId = env.WEAVE_CLOUDFLARE_ACCOUNT_ID ?? "";
  const token = env.WEAVE_CLOUDFLARE_AI_TOKEN ?? "";
  if (!/^[0-9a-f]{32}$/.test(accountId) || !/^[\x21-\x7e]{20,400}$/.test(token)) return null;
  return createCloudflareFill({ accountId, token });
}

const handlers = createFillHandlers({
  provider: configuredFill(),
  quota: usesFillFixture(process.env) ? async () => ({ allowed: true }) : configuredSpeechQuota(),
});
export const { GET, POST } = handlers;
