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

const letter = /[\p{L}\p{N}]/u;

/** Whether the words state a phrase as whole words, not as part of a longer word. */
export function states(words: string, phrase: string): boolean {
  const said = normalized(words);
  const wanted = normalized(phrase);
  if (!wanted) return false;
  for (let at = said.indexOf(wanted); at >= 0; at = said.indexOf(wanted, at + 1)) {
    const before = said[at - 1];
    const after = said[at + wanted.length];
    if ((before === undefined || !letter.test(before)) && (after === undefined || !letter.test(after))) return true;
  }
  return false;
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
 * A web address the model proposed, kept only as the words wrote it. If the words hold the whole
 * address it is kept; if they hold only its domain, only the domain is kept, never a path the
 * model added. Anything else is dropped.
 */
export function statedLink(words: string, proposed: string): string | null {
  const candidate = /^[a-z][a-z0-9+.-]*:/iu.test(proposed) ? proposed : `https://${proposed}`;
  if (!isWebLink(candidate)) return null;
  const url = new URL(candidate);
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) return null;
  const said = words.toLowerCase();
  const address = proposed.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "").replace(/\/+$/u, "").toLowerCase();
  if (address.includes("/") || url.search || url.hash) {
    if (said.includes(address)) return url.href;
  }
  // Only the domain as the words wrote it, with or without "www.", and no port the model added.
  const bare = host.replace(/^www\./u, "");
  if (states(words, host)) return `${url.protocol}//${host}`;
  return states(words, bare) ? `${url.protocol}//${bare}` : null;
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
    isGlobal: output.isGlobal === true && GLOBAL_WORDS.some((phrase) => states(words, phrase)),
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
