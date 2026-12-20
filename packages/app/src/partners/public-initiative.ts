import {
  parsePublicInitiative, publicInitiativeUrl,
  type AboutBlock, type PublicInitiative, type PublicInitiativeProject, type PublicInitiativeWork, type PublicSupportListing,
} from "@weave/api/public-initiative-contract";
import { CAPITALS } from "../capitals.ts";
import { fullDate } from "../dates.ts";
import type { CapitalKey, PublicAsk } from "../listing.ts";

/** How long the page waits for one initiative before it says the needs and offers could not be checked. */
const WAIT_MS = 8000;

export type InitiativeLookup =
  | { status: "found"; initiative: PublicInitiative }
  /** The public list shows no project at this address. */
  | { status: "missing" }
  /** The public list is not switched on here. */
  | { status: "off" };

/**
 * One public initiative with its current, confirmed public needs and offers, read fresh on every opening:
 * never from the browser's cache or the list the person came from, so a listing withdrawn or expired since
 * is gone the next time the page opens (QA notes, 25 November 2026). Sent with nothing of the person's. An
 * answer for another project, a refusal or a timeout rejects.
 */
export async function requestPublicInitiative(uri: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<InitiativeLookup> {
  const response = await request(publicInitiativeUrl(uri), {
    credentials: "omit", cache: "no-store", headers: { Accept: "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]),
  });
  if (response.status === 404) return { status: "missing" };
  if (!response.ok) throw Error("public_initiative_unavailable");
  const answer = parsePublicInitiative(await response.json());
  if ("status" in answer) return { status: "off" };
  if (answer.project.uri !== uri) throw Error("public_initiative_unavailable");
  return { status: "found", initiative: answer };
}

const day = (value: string) => fullDate(new Date(value).toISOString().slice(0, 10));
const capitalKeys = (forms: readonly string[]): CapitalKey[] =>
  CAPITALS.filter((capital) => forms.includes(capital.key)).map((capital) => capital.key);

/** A published need or offer as a public Ask card reads it: its kinds, title, description and how long it is open. */
export function publicAsk(listing: PublicSupportListing): PublicAsk {
  return {
    title: listing.title,
    description: listing.description ?? "",
    capitals: capitalKeys(listing.capitalForms),
    terms: listing.expiresAt
      ? `Listed on ${day(listing.createdAt)}, open until ${day(listing.expiresAt)}.`
      : `Listed on ${day(listing.createdAt)}.`,
  };
}

/** Up to two letters from a name, for the mark that stands in for a record's picture where it has none (DL-151). */
export function initialsOf(name: string): string {
  const words = name.replace(/\([^)]*\)/gu, " ").split(/[\s\-_/]+/u).filter((word) => /\p{L}|\p{N}/u.test(word));
  const letters = (words.length > 1 ? [words[0]!, words[1]!] : words.slice(0, 1)).map((word) => [...word.replace(/^[^\p{L}\p{N}]+/u, "")][0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

/** A public initiative's own words as the page lays them out: headings, paragraphs, and runs of items as one list. */
export type AboutPart = { kind: "heading" | "paragraph"; text: string } | { kind: "list"; items: string[] };

function aboutParts(blocks: readonly AboutBlock[]): AboutPart[] {
  const parts: AboutPart[] = [];
  for (const block of blocks) {
    const last = parts.at(-1);
    if (block.kind !== "item") parts.push({ kind: block.kind, text: block.text });
    else if (last?.kind === "list") last.items.push(block.text);
    else parts.push({ kind: "list", items: [block.text] });
  }
  return parts;
}

/**
 * The initiative's words as its page shows them (DL-159): the passages the list holds, whose first one opens the
 * page, and every part of the full text once its record has been read. The opening never changes when the full text
 * arrives, so nothing on the page moves. `full` is empty when the opening already says all of it.
 */
export function ownWords(project: Pick<PublicInitiativeProject, "description" | "about"> | undefined, listed: readonly string[]): {
  passages: readonly string[]; full: AboutPart[];
} {
  const passages = project?.description.length ? project.description : listed;
  const about = project?.about;
  if (!about?.length) return { passages, full: [] };
  const opening = passages[0] ?? about.find(({ kind }) => kind !== "heading")?.text ?? about[0]!.text;
  return about.length === 1 && about[0]!.text === opening
    ? { passages: [opening], full: [] } : { passages: [opening], full: aboutParts(about) };
}

/**
 * One piece of work's words as its row and its part of the page show them: the summary opens, and the long
 * description follows it where the record has one. `full` is empty when the summary is all there is.
 */
export function workWords(work: Pick<PublicInitiativeWork, "summary" | "about">): { passages: readonly string[]; full: AboutPart[] } {
  const parts = aboutParts(work.about ?? []);
  if (!parts.length) return { passages: work.summary ? [work.summary] : [], full: [] };
  const first = parts.find((part) => part.kind !== "heading");
  const opening = work.summary ?? (first?.kind === "list" ? first.items[0] : first?.text) ?? "";
  // One paragraph and no summary is all opening, so there is nothing more to read.
  if (!work.summary && parts.length === 1 && first?.kind === "paragraph") return { passages: [opening], full: [] };
  return { passages: opening ? [opening] : [], full: work.summary ? [{ kind: "paragraph", text: work.summary }, ...parts] : parts };
}

const names = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });
/**
 * Who did a piece of work and the rights it names, each as a sentence of small print. The project names its
 * contributors and nobody confirms them, so the line says whose list it is.
 */
export function workCredits(work: Pick<PublicInitiativeWork, "contributors" | "rights">): string[] {
  const people = work.contributors?.map(({ name, role }) => role ? `${name} (${role})` : name) ?? [];
  return [
    ...(people.length ? [`Contributors, as the project lists them: ${names.format(people)}.`] : []),
    ...(work.rights ? [`Rights: ${work.rights}.`] : []),
  ];
}

/** The `lang` the initiative's own words carry: one named language, or none where it names none or several. */
export const wordsLanguage = (tags: readonly string[] | undefined): string | undefined => tags?.length === 1 ? tags[0] : undefined;

const month = (iso: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

/** When the work runs, as a sentence, or null when its activity gives no dates. */
export function workDates(work: PublicInitiativeWork | undefined, now = Date.now()): string | null {
  const { startDate, endDate } = work ?? {};
  const over = endDate !== undefined && Date.parse(endDate) <= now;
  // Work that starts and ends in one month names it once.
  if (startDate && endDate && month(startDate) === month(endDate)) return `The work ${over ? "ran" : "runs"} in ${month(startDate)}.`;
  if (startDate && endDate) return `The work ${over ? "ran" : "runs"} from ${month(startDate)} to ${month(endDate)}.`;
  if (startDate) return `The work ${Date.parse(startDate) > now ? "starts" : "started"} in ${month(startDate)}.`;
  if (endDate) return over ? `The work ended in ${month(endDate)}.` : `The work runs until ${month(endDate)}.`;
  return null;
}

/** When the work runs, in a few words, for the facts line and the row's label: "Since March 2025". */
export function workSpan(work: PublicInitiativeWork | undefined, now = Date.now()): string | null {
  const { startDate, endDate } = work ?? {};
  if (startDate && endDate) return month(startDate) === month(endDate) ? month(startDate) : `${month(startDate)} to ${month(endDate)}`;
  if (startDate) return `${Date.parse(startDate) > now ? "Starts in" : "Since"} ${month(startDate)}`;
  if (endDate) return `${Date.parse(endDate) <= now ? "Ended in" : "Until"} ${month(endDate)}`;
  return null;
}

/** The year the publisher's organization was founded. */
export const foundedYear = (iso: string): number => new Date(iso).getUTCFullYear();
