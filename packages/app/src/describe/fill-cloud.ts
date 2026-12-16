/**
 * Cloud fill: a person who agrees can have the words they said or typed sorted into an
 * initiative's fields, or into need and offer cards, by the provider the agreement names (the
 * owner's decision of 14 December 2026, in `docs/platform/open-decisions.md`).
 *
 * What the code holds to:
 * - It is one more engine after the keyword rules, which always answer first. Any failure, from
 *   words too long to send to a provider that is down, falls back to the keyword card.
 * - The words are sent once to Weave's own `/api/fill`, with the fill agreement, the language
 *   chosen, no cookies and nothing else. They are never stored, on the device or the server.
 * - The ledger counts the words that left: the engine reports them just before they are sent,
 *   whether or not an answer comes back.
 * - Every value that comes back is read as data against the contract and is only a proposal.
 * - Nothing selects it yet. A page passes it to `structureEngines` only for a person who agreed.
 */
import {
  CLOUD_FILL,
  FillRequestError,
  parseFillFailure,
  parseFillRequest,
  parseFillResult,
  parseFillStatus,
  type FillFailure,
  type FillRequest,
  type FillStatus,
} from "@weave/api/fill-contract";
import { speechRetryAt } from "@weave/api/transcribe-contract";
import { EMPTY_ASK, parseExtraction, type AskChunk, type AskExtraction, type AskKind } from "../intake/contracts.ts";
import { SuggestionSchema, type Initiative } from "./contracts.ts";
import { countWords } from "./keywords.ts";
import type { RefineContext, StructureEngine } from "./structure.ts";

/** Why a fill did not come back. The keyword card stands either way; a page may say why. */
export class CloudFillProblem extends Error {
  readonly code: FillFailure;
  readonly retryAt: number | undefined;
  constructor(code: FillFailure, retryAt?: number) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

/** The name the AI ledger records for cloud fill. */
export const CLOUD_FILL_MODEL = `${CLOUD_FILL.provider}, ${CLOUD_FILL.model}`;

/**
 * How long sending the words and getting a proposal may take. It is longer than the server allows
 * itself (`@weave/api` fill), so the server's own answer arrives first.
 */
export const CLOUD_FILL_MS = 40000;

/**
 * Asks the server whether cloud fill is on. Null means the server did not answer: it could not be
 * reached, or said something unexpected.
 */
export async function fetchFillStatus(send: typeof fetch = fetch, timeoutMs = 4000): Promise<FillStatus | null> {
  try {
    const response = await send(CLOUD_FILL.path, { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return body !== null && typeof body === "object" && "enabled" in body ? parseFillStatus(body) : null;
  } catch {
    return null;
  }
}

export interface FillOptions {
  send?: typeof fetch;
  timeoutMs?: number;
  /** The language the person chose, as a BCP 47 tag such as `pt-BR`, or null. */
  language?: string | null;
}

/** The words a request carries, as the ledger counts them. */
function wordsIn(request: FillRequest): number {
  return countWords(request.mode === "describe" ? request.text : request.chunks.map((chunk) => chunk.text).join(" "));
}

/**
 * Sends one fill and reads the answer. Checks the request with the server's own rules first, so
 * words too long or empty never leave. Calls `sent` with the word count just before they leave.
 */
export async function sendFill(
  request: FillRequest,
  signal: AbortSignal,
  { send = fetch, timeoutMs = CLOUD_FILL_MS, sent = () => {} }: Omit<FillOptions, "language"> & { sent?: (words: number) => void } = {},
) {
  signal.throwIfAborted();
  let checked: FillRequest;
  try {
    checked = parseFillRequest(request);
  } catch (error) {
    throw new CloudFillProblem(error instanceof FillRequestError ? error.code : "invalid_request");
  }
  const body = JSON.stringify(checked);
  if (new TextEncoder().encode(body).byteLength > CLOUD_FILL.maxBytes) throw new CloudFillProblem("words_too_long");
  const deadline = AbortSignal.timeout(timeoutMs);
  let response: Response;
  let answer: unknown;
  // Counted once the words are handed to the network, so the ledger never says fewer left than did.
  sent(wordsIn(checked));
  try {
    response = await send(CLOUD_FILL.path, {
      method: "POST",
      headers: { "Content-Type": "application/json", [CLOUD_FILL.agreementHeader]: CLOUD_FILL.agreement },
      body,
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.any([signal, deadline]),
    });
    answer = await response.json().catch(() => null);
  } catch {
    signal.throwIfAborted();
    throw new CloudFillProblem(deadline.aborted ? "fill_timeout" : "fill_failed");
  }
  signal.throwIfAborted();
  if (!response.ok) throw new CloudFillProblem(parseFillFailure(answer), speechRetryAt(response.headers.get("retry-after"), Date.now()));
  try {
    return parseFillResult(answer, checked);
  } catch {
    throw new CloudFillProblem("fill_failed");
  }
}

/**
 * Cloud fill as an engine for `structureWords`. It proposes a name, a description, places, the
 * global flag, links and kinds of work; the fields it does not propose keep the keyword card's.
 * Its places and global flag are checked against the words on the server, so they may be used.
 */
export function cloudFillEngine({ send, timeoutMs, language = null }: FillOptions = {}): StructureEngine {
  return {
    engine: "cloud",
    model: CLOUD_FILL_MODEL,
    statesPlaces: true,
    async refine(text: string, signal: AbortSignal, context?: RefineContext): Promise<Initiative> {
      const fill = await sendFill({ mode: "describe", text, language }, signal, {
        ...(send ? { send } : {}),
        ...(timeoutMs ? { timeoutMs } : {}),
        ...(context ? { sent: context.sent } : {}),
      });
      if (fill.mode !== "describe") throw new CloudFillProblem("fill_failed");
      const base = context?.base;
      const proposed = {
        name: fill.name || base?.name || "",
        description: fill.description || base?.description || "",
        locations: fill.places,
        isGlobal: fill.isGlobal,
        links: fill.links.length ? fill.links : (base?.links ?? []),
        lenses: fill.lenses.length ? fill.lenses : (base?.lenses ?? []),
        stage: base?.stage ?? null,
        themes: base?.themes ?? [],
        beneficiaries: base?.beneficiaries ?? [],
        languages: base?.languages ?? [],
        confidence: base?.confidence ?? 0,
      };
      const parsed = SuggestionSchema.safeParse(proposed);
      if (!parsed.success) throw new CloudFillProblem("fill_failed");
      return parsed.data;
    },
  };
}

/**
 * Cloud fill for a needs or offers step: the chunks the keyword rules picked, sorted into up to
 * four cards that point back to them. The answer must pass the same checks as the browser
 * model's, so a page can use it where it would use that one. Throws on any failure, which leaves
 * the keyword cards.
 */
export async function cloudAsks(
  chunks: AskChunk[],
  kind: AskKind,
  signal: AbortSignal,
  { send, timeoutMs, language = null, sent }: FillOptions & { sent?: (words: number) => void } = {},
): Promise<AskExtraction> {
  const fill = await sendFill({ mode: "asks", kind, chunks: chunks.map(({ key, text }) => ({ key, text })), language }, signal, {
    ...(send ? { send } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(sent ? { sent } : {}),
  });
  if (fill.mode !== "asks") throw new CloudFillProblem("fill_failed");
  const extraction = {
    items: fill.items.map((card) => ({
      sourceKey: card.sourceKey,
      value: { ...EMPTY_ASK, title: card.title, description: card.description, capitalForms: card.capitalForms },
    })),
    heard: fill.heard,
  };
  try {
    return parseExtraction(extraction, chunks);
  } catch {
    throw new CloudFillProblem("fill_failed");
  }
}
