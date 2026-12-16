// What of a model's answer Weave passes on. The prompt asks the model to use only what the words
// state, but a prompt is not a guarantee, and the words may try to steer it. So the rules the
// device engines keep are enforced here, after the model answers: a name, a place, a link and the
// global flag are kept only where the person's own words state them, every value is cut to the
// app's limits, and anything that does not fit the contract is dropped rather than repaired.
import {
  CLOUD_FILL,
  FILL_CAPITALS,
  FILL_FIELDS,
  FILL_LENSES,
  isWebLink,
  type AskFillCard,
  type FillCapital,
  type FillLens,
  type FillRequest,
  type FillResult,
} from "./fill-contract.ts";
import { FillError } from "./fill-provider.ts";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Text compared without case, accents or runs of spaces, so "Lisboa" in the words matches "lisboa". */
export function normalized(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Whether the words state a phrase as whole words, not as part of a longer word. Uses Unicode
 * code-point boundaries so astral letters never split across UTF-16 code units.
 */
export function states(words: string, phrase: string, { noHyphenBefore = false } = {}): boolean {
  const said = normalized(words);
  const wanted = normalized(phrase);
  if (!wanted) return false;
  const before = noHyphenBefore ? String.raw`[\p{L}\p{N}-]` : String.raw`[\p{L}\p{N}]`;
  return new RegExp(String.raw`(?<!${before})${escapeRegex(wanted)}(?![\p{L}\p{N}])`, "u").test(said);
}

/**
 * Words that say the work is global. The flag is kept only when one of these is in the words, so
 * in a language not listed here the person ticks it themself. That errs on the side of leaving it off.
 */
const GLOBAL_WORDS = [
  "global", "globally", "worldwide", "world-wide", "world wide", "around the world", "all over the world", "across the world",
  "across the globe", "around the globe", "all over the globe",
  "international", "internationally", "mundial", "todo el mundo", "todo o mundo", "internacional", "monde entier", "mondial",
  "weltweit", "mondiale", "in tutto il mondo",
];

const clean = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * Finds `needle` in NFC case-folded `said` at true URL/domain boundaries (never after letters,
 * digits, marks, `.`, `_`, `@`, `-` or a path `/`, and never followed by a continuing host/path
 * token). Returns the protocol the words wrote before it (`"http:"` only if written as `http://`).
 */
function matchAddress(said: string, needle: string, fullAddress: boolean): "http:" | "https:" | null {
  if (!needle) return null;
  const after = fullAddress
    ? String.raw`(?=$|[\s,;!?)\]"'<>]|\/(?:$|[\s.,;!?)\]"'<>])|\.(?:$|[\s,;!?)\]"'<>]))`
    : String.raw`(?![\p{L}\p{N}\p{M}_-]|\.(?=[\p{L}\p{N}\p{M}]))`;
  const pattern = new RegExp(
    String.raw`(?<![\p{L}\p{N}\p{M}._@/-])(https?:\/\/)?${escapeRegex(needle)}${after}`,
    "gu",
  );
  let matched: "http:" | "https:" | null = null;
  for (const hit of said.matchAll(pattern)) {
    const scheme = hit[1];
    if (scheme === "https://") return "https:";
    matched = scheme === "http://" ? "http:" : "https:";
  }
  return matched;
}

/**
 * A web address the model proposed, kept only as the words wrote it. If the words hold the whole
 * address it is kept; if they hold only its domain, only the domain is kept, never a path the
 * model added. Accents are never stripped, email/subdomain/hyphen lookalikes are rejected, and
 * `http://` is kept only when the words explicitly wrote `http://`. Anything else is dropped.
 */
export function statedLink(words: string, proposed: string): string | null {
  const candidate = /^[a-z][a-z0-9+.-]*:/iu.test(proposed) ? proposed : `https://${proposed}`;
  if (!isWebLink(candidate)) return null;
  const url = new URL(candidate);
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) return null;
  const said = words.normalize("NFC").toLowerCase();
  const withoutScheme = proposed.normalize("NFC").replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "").toLowerCase();
  const address = withoutScheme.replace(/\/+$/u, "");
  if (address.includes("/") || url.search || url.hash) {
    const protocol = matchAddress(said, address, true);
    if (protocol) {
      const kept = new URL(url.href);
      kept.protocol = protocol === "http:" && url.protocol === "http:" ? "http:" : "https:";
      return kept.href;
    }
  }
  // Only the domain as the words wrote it, with or without "www.", and no port the model added.
  const rawHost = (withoutScheme.split(/[/?#]/u, 1)[0] ?? "").replace(/:\d+$/u, "");
  const hostForms = [...new Set([host, rawHost])].filter((value) => value.includes(".") && !value.startsWith(".") && !value.endsWith("."));
  for (const form of hostForms) {
    const protocol = matchAddress(said, form, false);
    if (protocol) return `${protocol === "http:" && url.protocol === "http:" ? "http:" : "https:"}//${host}`;
  }
  const bare = host.replace(/^www\./u, "");
  const bareForms = [...new Set([bare, rawHost.replace(/^www\./u, "")])].filter((value) => value.includes(".") && !value.startsWith(".") && !value.endsWith("."));
  for (const form of bareForms) {
    const protocol = matchAddress(said, form, false);
    if (protocol) return `${protocol === "http:" && url.protocol === "http:" ? "http:" : "https:"}//${bare}`;
  }
  return null;
}

function describe(words: string, output: Record<string, unknown>): FillResult {
  const name = clean(output.name).slice(0, FILL_FIELDS.name);
  const places: string[] = [];
  for (const value of list(output.places)) {
    const place = clean(value);
    if (place.length < 1 || place.length > FILL_FIELDS.place || !states(words, place)) continue;
    if (places.some((kept) => normalized(kept) === normalized(place))) continue;
    if (places.length < FILL_FIELDS.places) places.push(place);
  }
  const links: string[] = [];
  for (const value of list(output.links)) {
    const link = typeof value === "string" ? statedLink(words, value.trim()) : null;
    if (link && !links.includes(link) && links.length < FILL_FIELDS.links) links.push(link);
  }
  const lenses = [...new Set(list(output.lenses).filter((lens): lens is FillLens => (FILL_LENSES as readonly unknown[]).includes(lens)))].slice(0, FILL_FIELDS.lenses);
  return {
    mode: "describe",
    name: states(words, name) ? name : "",
    description: clean(output.description).slice(0, FILL_FIELDS.description),
    places,
    isGlobal: output.isGlobal === true && GLOBAL_WORDS.some((phrase) => states(words, phrase, { noHyphenBefore: true })),
    links,
    lenses,
  };
}

function asks(request: Extract<FillRequest, { mode: "asks" }>, output: Record<string, unknown>): FillResult {
  const order = new Map(request.chunks.map((chunk, index) => [chunk.key, index]));
  const cards: AskFillCard[] = [];
  for (const value of list(output.items)) {
    const item = object(value);
    const sourceKey = item?.sourceKey;
    if (!item || typeof sourceKey !== "string" || !order.has(sourceKey) || cards.some((card) => card.sourceKey === sourceKey)) continue;
    const title = clean(item.title).slice(0, FILL_FIELDS.cardTitle).trim();
    if (!title) continue;
    const description = clean(item.description).slice(0, FILL_FIELDS.cardDescription) || null;
    const capitalForms = [...new Set(list(item.capitalForms).filter((form): form is FillCapital => (FILL_CAPITALS as readonly unknown[]).includes(form)))];
    cards.push({ sourceKey, title, description, capitalForms });
  }
  cards.sort((a, b) => order.get(a.sourceKey)! - order.get(b.sourceKey)!);
  const items = cards.slice(0, CLOUD_FILL.maxCards);
  // How many the words held in all. With fewer than four cards that is the cards kept; with four,
  // the model's count, but never fewer than four or more than the chunks sent.
  const said = typeof output.heard === "number" && Number.isInteger(output.heard) ? output.heard : 0;
  const heard = items.length < CLOUD_FILL.maxCards ? items.length : Math.min(Math.max(said, items.length), request.chunks.length);
  return { mode: "asks", items, heard };
}

/** The model's answer, checked against the words it was given. Throws `fill_failed` when it is not an answer at all. */
export function checkedFill(request: FillRequest, output: unknown): FillResult {
  const answer = object(output);
  if (!answer) throw new FillError(502, "fill_failed");
  return request.mode === "describe" ? describe(request.text, answer) : asks(request, answer);
}
