// A public initiative's full detail (DL-159), read live from the records in its publisher's own repository when
// its page opens: the project's own words with their headings and lists, the activity's dates, what the publisher
// says about itself, when it was founded, its web addresses and the languages the words are in. Every value is
// plain text held to the page's limits. Images stay out (open decision D30), and so do places beyond the label the
// index keeps, contributors and contact details: a sentence with an email address or a phone number is left out.
import type { CertifiedProjectProvider } from "./certified-project-provider.ts";
import { organizationLinks } from "./certified-project-provider.ts";
import {
  ABOUT_BLOCKS_MAX, ABOUT_TEXT_MAX, ABOUT_TOTAL_MAX, languageTag, LANGUAGES_MAX, PUBLISHER_ABOUT_MAX, PUBLISHER_ABOUT_TOTAL_MAX,
  PUBLISHER_LINKS_MAX, type AboutBlock, type PublicInitiativeLink, type PublicInitiativeWork,
} from "./public-initiative-contract.ts";
import { parseProjectUri, PROJECT_COLLECTION, recordUri } from "./project-uri.ts";

const ORGANIZATION = "app.certified.actor.organization";
const PROFILE = "app.certified.actor.profile";
const ACTIVITY = "org.hypercerts.claim.activity";
const DESCRIPTION_STRING = "org.hypercerts.defs#descriptionString";
const LEAFLET = "pub.leaflet.pages.linearDocument";

/** What a page may add to a public initiative from its live records. Every part is optional. */
export type ProjectDetail = {
  links: PublicInitiativeLink[];
  about?: AboutBlock[];
  languages?: string[];
  work?: PublicInitiativeWork;
  publisherAbout?: string[];
  founded?: string;
};
export const NO_PROJECT_DETAIL: ProjectDetail = Object.freeze({ links: [] });

/** The records a project's detail is made from, as its repository gave them, or null where one was not read. */
export type ProjectRecords = {
  collection: Record<string, unknown> | null;
  organization: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  activity: Record<string, unknown> | null;
};

/** Reads a project's detail by its address. May reject or ignore the signal; the handler bounds it. */
export type ProjectDetailReader = (uri: string, signal: AbortSignal) => Promise<unknown>;

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

// Contact details are left out whole sentence by whole sentence, as the index leaves out passages: an email
// address, a mailto link, or nine digits or more in a run such as a phone number. Web addresses stay, as text.
const contact = /[\p{L}\p{N}._+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}|\bmailto:|(?:\+?\d[\s().-]*){9,}/iu;
const hidden = /[\p{Cc}\p{Cf}\p{Surrogate}]/gu;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

/** One paragraph's words on one line, without contact details, control characters or a lone surrogate. */
function readable(value: string, max: number): string {
  let kept = "";
  for (const { segment } of sentences.segment(value.replace(hidden, " "))) {
    const sentence = segment.replace(/\s+/gu, " ").trim();
    if (!sentence || contact.test(sentence)) continue;
    const longer = kept ? `${kept} ${sentence}` : sentence;
    if (longer.length > max) break;
    kept = longer;
  }
  return kept;
}

/** Plain text as paragraphs: a blank line ends one, and a line that starts with a bullet is an item of a list. */
function plainBlocks(value: string): AboutBlock[] {
  const blocks: AboutBlock[] = [];
  for (const paragraph of value.slice(0, 50_000).split(/\n\s*\n/u)) {
    let words: string[] = [];
    const flush = () => {
      const text = readable(words.join(" "), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "paragraph", text });
      words = [];
    };
    for (const line of paragraph.split("\n")) {
      const item = /^\s*(?:[-*•‣◦]|\d{1,3}[.)])\s+(.+)$/u.exec(line);
      if (!item) { words.push(line); continue; }
      flush();
      const text = readable(item[1]!, ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "item", text });
    }
    flush();
  }
  return blocks;
}

/** A Leaflet block's own plain text, or the empty string. */
const plaintext = (block: Record<string, unknown> | null): string =>
  typeof block?.plaintext === "string" ? block.plaintext.slice(0, 20_000) : "";

/**
 * A Leaflet document's headings, text and unordered lists, in order, up to the members-only line. Every other
 * kind of block, such as an image or an embed, is skipped, and its facets and links are never followed.
 */
function leafletBlocks(document: Record<string, unknown>): AboutBlock[] {
  if (!Array.isArray(document.blocks)) return [];
  const blocks: AboutBlock[] = [];
  const items = (children: unknown, depth: number) => {
    if (!Array.isArray(children) || depth > 2) return;
    for (const child of children.slice(0, 100)) {
      const entry = object(child);
      const text = readable(plaintext(object(entry?.content)), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "item", text });
      items(entry?.children, depth + 1);
    }
  };
  for (const input of document.blocks.slice(0, 200)) {
    const block = object(object(input)?.block);
    if (!block) continue;
    if (block.$type === "pub.leaflet.blocks.membersOnlyDelimiter") break;
    if (block.$type === "pub.leaflet.blocks.header") {
      const text = readable(plaintext(block), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "heading", text });
    } else if (block.$type === "pub.leaflet.blocks.text") {
      blocks.push(...plainBlocks(plaintext(block)));
    } else if (block.$type === "pub.leaflet.blocks.unorderedList") {
      items(block.children, 0);
    }
  }
  return blocks;
}

/** A description as the Hypercerts Lexicons allow it: inline text or a Leaflet document. A reference is not followed. */
function descriptionBlocks(value: unknown): AboutBlock[] {
  const description = object(value);
  if (description?.$type === DESCRIPTION_STRING && typeof description.value === "string") return plainBlocks(description.value);
  if (description && (description.$type === LEAFLET || (description.$type === undefined && Array.isArray(description.blocks))))
    return leafletBlocks(description);
  return [];
}

/** Blocks within the page's limits: a heading is not left last with nothing under it. */
function bounded(blocks: AboutBlock[], maxBlocks: number, maxTotal: number): AboutBlock[] {
  const kept: AboutBlock[] = [];
  let total = 0;
  for (const block of blocks) {
    if (kept.length === maxBlocks || total + block.text.length > maxTotal) break;
    kept.push(block);
    total += block.text.length;
  }
  while (kept.at(-1)?.kind === "heading") kept.pop();
  return kept;
}

/** The opening of a short description that its long one goes on from, without the ellipsis that cut it. */
const opening = (text: string) => text.replace(/(?:\.\.\.|…)$/u, "").trim().toLocaleLowerCase();
const said = (words: string, blocks: readonly AboutBlock[]) => {
  const start = opening(words);
  return start.length > 0 && blocks.some(({ text }) => text.toLocaleLowerCase().startsWith(start));
};

/** A record's date as ISO 8601 in UTC, or undefined. */
function date(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 64 || !/^\d{4}-\d{2}-\d{2}T/u.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).getUTCFullYear() >= 1 ? new Date(time).toISOString() : undefined;
}

/** One line of a record's text, held to a page's rules, or undefined. */
function line(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = readable(value.slice(0, max * 4), max);
  return text || undefined;
}

/** The record key of the first activity the collection lists from its publisher's own repository, as the index reads it. */
export function ownActivityKey(collection: Record<string, unknown> | null, publisher: string): string | null {
  if (!Array.isArray(collection?.items)) return null;
  for (const item of collection.items.slice(0, 1000)) {
    const target = recordUri(object(object(item)?.itemIdentifier)?.uri, ACTIVITY);
    if (target?.did === publisher) return target.uri.slice(target.uri.lastIndexOf("/") + 1);
  }
  return null;
}

const named = (value: Record<string, unknown> | null, type: string) => value && value.$type === type ? value : null;

/**
 * A public initiative's detail from its records. A collection that is not a public project, or a publisher whose
 * organization is no longer public, gives nothing, so a page shows only what the index already holds.
 */
export function projectDetail(records: ProjectRecords): ProjectDetail {
  const collection = named(records.collection, PROJECT_COLLECTION);
  const organization = named(records.organization, ORGANIZATION);
  const profile = named(records.profile, PROFILE);
  if (!collection || collection.type !== "project" || (collection.visibility !== undefined && collection.visibility !== "public"))
    return NO_PROJECT_DETAIL;
  if (records.organization && (!organization || (organization.visibility !== undefined && organization.visibility !== "public")
    || organization.unlisted === true)) return NO_PROJECT_DETAIL;

  const described = descriptionBlocks(collection.description);
  const short = line(collection.shortDescription, ABOUT_TEXT_MAX);
  const about = bounded([...short && !said(short, described) ? [{ kind: "paragraph" as const, text: short }] : [], ...described],
    ABOUT_BLOCKS_MAX, ABOUT_TOTAL_MAX);

  const languages = [...new Set((Array.isArray(collection.langs) ? collection.langs.slice(0, LANGUAGES_MAX) : [])
    .map(languageTag).filter((tag): tag is string => tag !== null))];

  const activity = named(records.activity, ACTIVITY);
  const title = activity && line(activity.title, 256);
  const summary = activity && line(activity.shortDescription, ABOUT_TEXT_MAX);
  const projectTitle = typeof collection.title === "string" ? collection.title.trim().toLocaleLowerCase() : "";
  const startDate = activity ? date(activity.startDate) : undefined;
  const endDate = activity ? date(activity.endDate) : undefined;
  const work: PublicInitiativeWork = {
    ...(title && title.toLocaleLowerCase() !== projectTitle ? { title } : {}),
    ...(summary && !said(summary, about) && (!short || opening(short) !== opening(summary)) ? { summary } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate && (!startDate || endDate >= startDate) ? { endDate } : {}),
  };

  const publisherWords = organization ? descriptionBlocks(organization.longDescription) : [];
  const ownWords = publisherWords.length ? publisherWords
    : typeof profile?.description === "string" ? plainBlocks(profile.description.slice(0, 2_560)) : [];
  const publisherAbout = bounded(ownWords.map(({ text }) => ({ kind: "paragraph" as const, text })),
    PUBLISHER_ABOUT_MAX, PUBLISHER_ABOUT_TOTAL_MAX).map(({ text }) => text);
  const founded = organization ? date(organization.foundedDate) : undefined;

  // The organization's own addresses first, since a page leads with the first link, then the profile's website,
  // each said once.
  const links: PublicInitiativeLink[] = [];
  const website = typeof profile?.website === "string" ? [{ url: profile.website }] : [];
  for (const { url, label } of organizationLinks({ urls: [...(Array.isArray(organization?.urls) ? organization.urls : []), ...website] })) {
    if (links.length === PUBLISHER_LINKS_MAX) break;
    links.push({ label: label ?? new URL(url).hostname, url });
  }

  return {
    links,
    ...(about.length ? { about } : {}),
    ...(languages.length ? { languages } : {}),
    ...(Object.keys(work).length ? { work } : {}),
    ...(publisherAbout.length ? { publisherAbout } : {}),
    ...(founded ? { founded } : {}),
  };
}

/**
 * Reads a project's records from its publisher's own repository through the Certified read boundary: the
 * collection, the organization and the profile together, then the collection's own activity, which waits at most
 * `activityWaitMs` from the start, so a slow activity costs the dates and not the rest. A record that cannot be
 * read is left out.
 */
export function readProjectDetail(provider: Pick<CertifiedProjectProvider, "openRepo">, options: {
  activityWaitMs?: number; now?: () => number;
} = {}): ProjectDetailReader {
  const now = options.now ?? Date.now;
  const activityWaitMs = options.activityWaitMs ?? 1_200;
  return async (uri, signal) => {
    const started = now();
    const { did } = parseProjectUri(uri);
    const rkey = uri.slice(uri.lastIndexOf("/") + 1);
    const repo = await provider.openRepo(did, signal);
    if (!repo.ok) return NO_PROJECT_DETAIL;
    const value = (read: Awaited<ReturnType<typeof repo.value.read>> | null) => read?.ok ? read.value.value : null;
    const [collection, organization, profile] = await Promise.all([
      repo.value.read(PROJECT_COLLECTION, rkey), repo.value.read(ORGANIZATION, "self"), repo.value.read(PROFILE, "self"),
    ]);
    const records: ProjectRecords = {
      collection: value(collection), organization: value(organization), profile: value(profile), activity: null,
    };
    const activityKey = ownActivityKey(records.collection, did);
    const remaining = started + activityWaitMs - now();
    if (activityKey && remaining > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), remaining); });
      records.activity = value(await Promise.race([repo.value.read(ACTIVITY, activityKey), late]).finally(() => clearTimeout(timer)));
    }
    return projectDetail(records);
  };
}
