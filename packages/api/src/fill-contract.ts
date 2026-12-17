// What the browser and the server agree on for cloud fill: a person who agrees can have the words
// they said or typed sorted into an initiative's fields, or into need and offer cards, by the
// provider named here (the owner's decision of 14 December 2026, D35 for structuring). Every value
// that comes back is a proposal the person confirms. The app reads these values for its notice and
// its limits, so the words on the screen and the server's checks come from one place.
import { TRANSCRIPT_LIMIT } from "./transcribe-contract.ts";

export const CLOUD_FILL = {
  path: "/api/fill",
  /** The company and the service that read the words, as the notice names them. */
  provider: "Cloudflare Workers AI",
  company: "Cloudflare",
  model: "Llama 3.3 70B",
  /** The most characters of words one fill sends: the most one cloud speech recording comes back as. */
  maxCharacters: TRANSCRIPT_LIMIT,
  /** The largest request the server reads, as for every JSON endpoint. */
  maxBytes: 64_000,
  /**
   * Sent with every fill. It is a tripwire against a request the app did not make, not proof of
   * agreement. Its own header and value: agreeing to cloud speech never passes as agreeing to fill.
   */
  agreementHeader: "x-weave-fill-agreement",
  agreement: "cloud-fill",
  /** The most chunks of words one needs and offers fill sends. */
  maxChunks: 40,
  /** The most need or offer cards one fill proposes, as a person can add (DL-111). */
  maxCards: 4,
} as const;

/** What one fill sorts the words into. */
export type FillMode = "describe" | "asks";
export type FillAskKind = "needs" | "offers";

/** The kinds of work an initiative can be, as the app's lenses name them. */
export const FILL_LENSES = ["art_culture", "research", "technology", "place_based", "learning", "funders"] as const;
export type FillLens = (typeof FILL_LENSES)[number];

/** The forms of capital a need or offer can be, as the app's capitals name them. */
export const FILL_CAPITALS = ["financial", "material", "living", "social", "intellectual", "experiential", "spiritual", "cultural"] as const;
export type FillCapital = (typeof FILL_CAPITALS)[number];

/** One piece of a person's words, with the key the app gave it so a card can point back to it. */
export interface FillChunk {
  key: string;
  text: string;
}

export type FillRequest =
  | { mode: "describe"; text: string; language: string | null }
  | { mode: "asks"; kind: FillAskKind; chunks: FillChunk[]; language: string | null };

/** The proposed fields for an initiative. Each one is something the words state. */
export interface DescribeFill {
  mode: "describe";
  name: string;
  description: string;
  places: string[];
  isGlobal: boolean;
  links: string[];
  lenses: FillLens[];
}

export interface AskFillCard {
  sourceKey: string;
  title: string;
  description: string | null;
  capitalForms: FillCapital[];
}

/** The proposed need or offer cards, at most four, and how many the words held in all. */
export interface AskFill {
  mode: "asks";
  items: AskFillCard[];
  heard: number;
}

export type FillResult = DescribeFill | AskFill;

/** Field limits, the same as the app's own schemas. */
export const FILL_FIELDS = {
  name: 200,
  description: 800,
  place: 120,
  places: 8,
  link: 2048,
  links: 6,
  lenses: 5,
  cardTitle: 140,
  cardDescription: 600,
  sourceKey: 100,
} as const;

/** Why words were not sorted. Stable codes: the app chooses its words from them. */
export type FillFailure =
  | "method_not_allowed"
  | "origin_required"
  | "agreement_required"
  | "json_required"
  | "invalid_request"
  | "words_empty"
  | "words_too_long"
  | "request_timeout"
  /** Cloud fill is switched off or not configured. */
  | "fill_unavailable"
  | "fill_caller_limited"
  /** The daily allowance for Weave or its provider is used up. */
  | "fill_limit_reached"
  /** The provider has no capacity right now. */
  | "fill_busy"
  | "fill_timeout"
  | "fill_failed";

const FAILURES: readonly FillFailure[] = [
  "method_not_allowed",
  "origin_required",
  "agreement_required",
  "json_required",
  "invalid_request",
  "words_empty",
  "words_too_long",
  "request_timeout",
  "fill_unavailable",
  "fill_caller_limited",
  "fill_limit_reached",
  "fill_busy",
  "fill_timeout",
  "fill_failed",
];

export interface FillStatus {
  enabled: boolean;
  maxCharacters: number;
  maxBytes: number;
}

const OFF: FillStatus = { enabled: false, maxCharacters: CLOUD_FILL.maxCharacters, maxBytes: CLOUD_FILL.maxBytes };

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const positiveInteger = (value: unknown, most: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= most;

/** The server's answer about cloud fill, read as data. Anything unexpected means it is off. */
export function parseFillStatus(value: unknown): FillStatus {
  const status = object(value);
  if (status?.enabled !== true) return OFF;
  const { maxCharacters, maxBytes } = status;
  if (!positiveInteger(maxCharacters, CLOUD_FILL.maxCharacters) || !positiveInteger(maxBytes, CLOUD_FILL.maxBytes)) return OFF;
  return { enabled: true, maxCharacters, maxBytes };
}

/** A BCP 47 tag such as `pt-BR`, the language the person chose. Nothing else is passed to the model. */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,4}$/u.test(value);
}

const characters = (request: FillRequest) =>
  request.mode === "describe" ? request.text.length : request.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);

/**
 * A fill request read as data. Throws with a failure code for anything that is not one: the
 * server answers with it, and the app checks its own request with the same rules before sending.
 */
export function parseFillRequest(value: unknown): FillRequest {
  const body = object(value);
  const language = body?.language ?? null;
  if (!body || (language !== null && !isLanguageTag(language))) throw new FillRequestError("invalid_request");
  let request: FillRequest;
  if (body.mode === "describe") {
    if (typeof body.text !== "string" || Object.keys(body).some((key) => !["mode", "text", "language"].includes(key)))
      throw new FillRequestError("invalid_request");
    request = { mode: "describe", text: body.text, language };
  } else if (body.mode === "asks") {
    const { kind, chunks } = body;
    if ((kind !== "needs" && kind !== "offers") || !Array.isArray(chunks) || chunks.length > CLOUD_FILL.maxChunks ||
      Object.keys(body).some((key) => !["mode", "kind", "chunks", "language"].includes(key)))
      throw new FillRequestError("invalid_request");
    const read: FillChunk[] = [];
    for (const chunk of chunks as unknown[]) {
      const fields = object(chunk);
      if (!fields || typeof fields.key !== "string" || typeof fields.text !== "string" || !fields.key ||
        fields.key.length > FILL_FIELDS.sourceKey || Object.keys(fields).length !== 2)
        throw new FillRequestError("invalid_request");
      read.push({ key: fields.key, text: fields.text });
    }
    if (new Set(read.map((chunk) => chunk.key)).size !== read.length) throw new FillRequestError("invalid_request");
    request = { mode: "asks", kind, chunks: read, language };
  } else {
    throw new FillRequestError("invalid_request");
  }
  const total = characters(request);
  if (total > CLOUD_FILL.maxCharacters) throw new FillRequestError("words_too_long");
  const words = request.mode === "describe" ? request.text : request.chunks.map((chunk) => chunk.text).join(" ");
  if (!total || !words.trim()) throw new FillRequestError("words_empty");
  return request;
}

/** A request the contract refuses, with the code to answer. */
export class FillRequestError extends Error {
  readonly code: "invalid_request" | "words_empty" | "words_too_long";
  constructor(code: "invalid_request" | "words_empty" | "words_too_long") {
    super(code);
    this.code = code;
  }
}

const strings = (value: unknown, most: number, each: number): string[] | null =>
  Array.isArray(value) && value.length <= most && value.every((item) => typeof item === "string" && item.length > 0 && item.length <= each)
    ? (value as string[])
    : null;

const unique = <T>(values: readonly T[]) => new Set(values).size === values.length;

/**
 * The server's proposal, read as data by the app. Throws on anything that is not one, so a bad
 * answer is never shown as a proposal. Checks the shape and the limits; the server has already
 * checked that each place, link and the global flag is stated in the words.
 */
export function parseFillResult(value: unknown, request: FillRequest): FillResult {
  const body = object(value);
  if (!body || body.mode !== request.mode) throw new Error("Not a fill");
  if (request.mode === "describe") {
    const { name, description, places, isGlobal, links, lenses } = body;
    const placeList = strings(places, FILL_FIELDS.places, FILL_FIELDS.place);
    const linkList = strings(links, FILL_FIELDS.links, FILL_FIELDS.link);
    const lensList = strings(lenses, FILL_FIELDS.lenses, 40);
    if (typeof name !== "string" || name.length > FILL_FIELDS.name || typeof description !== "string" ||
      description.length > FILL_FIELDS.description || !placeList || typeof isGlobal !== "boolean" || !linkList || !lensList ||
      !lensList.every((lens) => (FILL_LENSES as readonly string[]).includes(lens)) || !unique(lensList) ||
      !linkList.every(isWebLink))
      throw new Error("Not a fill");
    return { mode: "describe", name, description, places: placeList, isGlobal, links: linkList, lenses: lensList as FillLens[] };
  }
  const { items, heard } = body;
  if (!Array.isArray(items) || items.length > CLOUD_FILL.maxCards || typeof heard !== "number" || !Number.isInteger(heard) ||
    items.length !== Math.min(heard, CLOUD_FILL.maxCards) || heard > request.chunks.length)
    throw new Error("Not a fill");
  const keys = new Set(request.chunks.map((chunk) => chunk.key));
  const cards: AskFillCard[] = [];
  for (const item of items as unknown[]) {
    const card = object(item);
    const forms = strings(card?.capitalForms, FILL_CAPITALS.length, 20);
    if (!card || typeof card.sourceKey !== "string" || !keys.has(card.sourceKey) || typeof card.title !== "string" ||
      !card.title.trim() || card.title.length > FILL_FIELDS.cardTitle ||
      !(card.description === null || (typeof card.description === "string" && card.description.length <= FILL_FIELDS.cardDescription)) ||
      !forms || !unique(forms) || !forms.every((form) => (FILL_CAPITALS as readonly string[]).includes(form)))
      throw new Error("Not a fill");
    cards.push({ sourceKey: card.sourceKey, title: card.title, description: card.description as string | null, capitalForms: forms as FillCapital[] });
  }
  if (!unique(cards.map((card) => card.sourceKey))) throw new Error("Not a fill");
  return { mode: "asks", items: cards, heard };
}

/** An address a link field may hold: http or https, with no user name or password in it. */
export function isWebLink(value: string): boolean {
  if (value.length > FILL_FIELDS.link) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** The failure code in an error answer, or `fill_failed` when the answer is anything else. */
export function parseFillFailure(value: unknown): FillFailure {
  const code = object(value)?.error;
  return typeof code === "string" && (FAILURES as readonly string[]).includes(code) ? (code as FillFailure) : "fill_failed";
}
