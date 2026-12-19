// A public initiative's full detail (DL-159, DL-161), read live from the records in its publisher's own
// repository when its page opens: the project's own words with their headings and lists, each piece of work with
// its long description, dates, contributors and rights, what the publisher says about itself, when it was founded,
// its web addresses and the languages the words are in. Every value is plain text held to the page's limits. A
// picture is never passed on as an address: the page asks Weave for the project's banner or a work's picture, and
// Weave reads the blob the project's own record names. Places beyond the label the index keeps and contact details
// stay out: a sentence with an email address or a phone number is left out.
import type { CertifiedProjectProvider } from "./certified-project-provider.ts";
import { organizationLinks } from "./certified-project-provider.ts";
import {
  ABOUT_BLOCKS_MAX, ABOUT_TEXT_MAX, ABOUT_TOTAL_MAX, CONTRIBUTOR_TEXT_MAX, CONTRIBUTORS_MAX, IMAGE_MAX_BYTES, languageTag,
  LANGUAGES_MAX, PUBLISHER_ABOUT_MAX, PUBLISHER_ABOUT_TOTAL_MAX, PUBLISHER_LINKS_MAX, RIGHTS_NAME_MAX, WORK_ABOUT_BLOCKS_MAX,
  WORK_ABOUT_TOTAL_MAX, workImageSlot, WORKS_MAX,
  type AboutBlock, type PublicInitiativeContributor, type PublicInitiativeLink, type PublicInitiativeWork,
} from "./public-initiative-contract.ts";
import { parseProjectUri, PROJECT_COLLECTION, PROJECT_DID, recordUri } from "./project-uri.ts";

const ORGANIZATION = "app.certified.actor.organization";
const PROFILE = "app.certified.actor.profile";
const ACTIVITY = "org.hypercerts.claim.activity";
const RIGHTS = "org.hypercerts.claim.rights";
const DESCRIPTION_STRING = "org.hypercerts.defs#descriptionString";
const LEAFLET = "pub.leaflet.pages.linearDocument";

/** What a page may add to a public initiative from its live records. Every part is optional. */
export type ProjectDetail = {
  links: PublicInitiativeLink[];
  about?: AboutBlock[];
  languages?: string[];
  works?: PublicInitiativeWork[];
  banner?: true;
  publisherAbout?: string[];
  founded?: string;
};
export const NO_PROJECT_DETAIL: ProjectDetail = Object.freeze({ links: [] });

/** The records a project's detail is made from, as its repository gave them, or null where one was not read. */
export type ProjectRecords = {
  /** The repository the project is in: its publisher's DID. */
  publisher: string;
  collection: Record<string, unknown> | null;
  organization: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  /** The collection's own activities, in its order, by record key. */
  activities: readonly { key: string; record: Record<string, unknown> | null }[];
  /** The rights records the activities point to, by address, each read at the version its activity names. */
  rights?: ReadonlyMap<string, Record<string, unknown>>;
  /** The profile record of each contributor an activity names by account, by DID. */
  profiles?: ReadonlyMap<string, Record<string, unknown>>;
};

/** Reads a project's detail by its address. May reject or ignore the signal; the handler bounds it. */
export type ProjectDetailReader = (uri: string, signal: AbortSignal) => Promise<unknown>;

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

// Contact details are left out whole sentence by whole sentence, as the index leaves out passages: an email
// address, a mailto link, or eight digits or more in a run such as a phone number. Web addresses stay, as text.
// Anyone can publish a record, so every pattern here must take time in step with its input: each repeat is either
// bounded or cannot match the same characters two ways.
const contact = /[\p{L}\p{N}._+-]{1,64}@[\p{L}\p{N}.-]{1,253}\.\p{L}{2,}|\bmailto:|(?:\+?\d[\s().-]*){8,}/iu;
// Dates and ranges of years are digits too. They are set aside before the test, unless more digits or a plus sign
// stand beside them, as in a phone number that only looks like one.
const DAY = String.raw`(?:(?:19|20)\d{2}-\d{2}-\d{2}|(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|[12]\d|3[01])[./-](?:19|20)\d{2}|(?:19|20)\d{2})`;
const dates = new RegExp(String.raw`(?<![\d+][\s().-]{0,3})${DAY}(?:\s?[-–/]\s?${DAY}){0,5}(?![\s().-]{0,3}\d)`, "gu");
const reachesSomeone = (sentence: string) => contact.test(sentence.replace(dates, "date"));
const invisible = /\p{Cf}/gu;
const unprintable = /[\p{Cc}\p{Surrogate}]/gu;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
/** A letter, a digit or a picture character. Words without one, such as a lone dash, are a placeholder. */
const saysSomething = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
/** The most of one record field that is read at all, well past what a page shows. */
const TEXT_READ_MAX = 50_000;

/**
 * One paragraph's words on one line, without contact details, control characters or a lone surrogate. An invisible
 * character is taken out rather than spaced, so it cannot split an address to hide it. Words that say nothing, such
 * as a dash typed to fill a field, are left out.
 */
function readable(value: string, max: number): string {
  let kept = "";
  for (const { segment } of sentences.segment(value.replace(invisible, "").replace(unprintable, " "))) {
    const sentence = segment.replace(/\s+/gu, " ").trim();
    if (!sentence) continue;
    const longer = kept ? `${kept} ${sentence}` : sentence;
    if (sentence.length > max) break;
    if (reachesSomeone(sentence)) continue;
    if (longer.length > max) break;
    kept = longer;
  }
  return saysSomething.test(kept) ? kept : "";
}

/** Plain text as paragraphs: a blank line ends one, and a line that starts with a bullet is an item of a list. */
function plainBlocks(value: string): AboutBlock[] {
  const blocks: AboutBlock[] = [];
  for (const paragraph of value.slice(0, TEXT_READ_MAX).split(/\n\s*\n/u)) {
    let words: string[] = [];
    const flush = () => {
      const text = readable(words.join(" "), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "paragraph", text });
      words = [];
    };
    for (const line of paragraph.split("\n")) {
      const item = /^\s*(?:[-*•‣◦]|\d{1,3}[.)])\s+(\S.*)$/su.exec(line);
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
  // All the blocks together share one allowance, so many long ones cost no more than one long description.
  let left = TEXT_READ_MAX;
  const take = (block: Record<string, unknown> | null) => {
    const text = plaintext(block).slice(0, left);
    left -= text.length;
    return text;
  };
  const items = (children: unknown, depth: number) => {
    if (!Array.isArray(children) || depth > 2) return;
    for (const child of children.slice(0, 100)) {
      const entry = object(child);
      const text = readable(take(object(entry?.content)), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "item", text });
      items(entry?.children, depth + 1);
    }
  };
  for (const input of document.blocks.slice(0, 200)) {
    const block = object(object(input)?.block);
    if (!block) continue;
    if (left <= 0 || block.$type === "pub.leaflet.blocks.membersOnlyDelimiter") break;
    if (block.$type === "pub.leaflet.blocks.header") {
      const text = readable(take(block), ABOUT_TEXT_MAX);
      if (text) blocks.push({ kind: "heading", text });
    } else if (block.$type === "pub.leaflet.blocks.text") {
      blocks.push(...plainBlocks(take(block)));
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

/** The record keys of the activities the collection lists from its publisher's own repository, in its order, each once. */
export function ownActivityKeys(collection: Record<string, unknown> | null, publisher: string, max = WORKS_MAX): string[] {
  const keys: string[] = [];
  if (!Array.isArray(collection?.items)) return keys;
  for (const item of collection.items.slice(0, 1000)) {
    const target = recordUri(object(object(item)?.itemIdentifier)?.uri, ACTIVITY);
    const key = target?.did === publisher ? target.uri.slice(target.uri.lastIndexOf("/") + 1) : null;
    if (key && !keys.includes(key)) keys.push(key);
    if (keys.length === max) break;
  }
  return keys;
}

const named = (value: Record<string, unknown> | null, type: string) => value && value.$type === type ? value : null;

const PICTURE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const BLOB = /^bafkrei[a-z2-7]{52}$/u;
/**
 * The blob a record names as a picture, where it is one a page may show: an image blob in the record's own
 * repository, of a kind browsers draw and no larger than Weave passes on. A picture named by a web address is
 * left out, since Weave fetches nothing from an address a record supplies.
 */
export function pictureBlob(value: unknown): string | null {
  const blob = object(object(value)?.image);
  const link = object(blob?.ref)?.$link;
  return blob?.$type === "blob" && typeof link === "string" && BLOB.test(link)
    && typeof blob.mimeType === "string" && PICTURE_TYPES.has(blob.mimeType)
    && typeof blob.size === "number" && Number.isInteger(blob.size) && blob.size > 0 && blob.size <= IMAGE_MAX_BYTES ? link : null;
}

/** What a picture's own first bytes say it is, or null where it is not a JPEG, PNG or WebP picture. */
export function pictureType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const starts = (at: number, ...values: number[]) => values.every((value, index) => bytes[at + index] === value);
  if (starts(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/**
 * The project's records where they are still a public project's: a collection that is not a public project, or a
 * publisher whose organization is no longer public, gives nothing.
 */
function publicProject(records: ProjectRecords) {
  const collection = named(records.collection, PROJECT_COLLECTION);
  const organization = named(records.organization, ORGANIZATION);
  if (!collection || collection.type !== "project" || (collection.visibility !== undefined && collection.visibility !== "public"))
    return null;
  if (records.organization && (!organization || (organization.visibility !== undefined && organization.visibility !== "public")
    || organization.unlisted === true)) return null;
  return { collection, organization, profile: named(records.profile, PROFILE) };
}

/** The blob of the picture a slot names, as the project's own records name it, or null. */
export function projectPictureBlob(records: ProjectRecords, slot: string): string | null {
  const shown = publicProject(records);
  if (!shown) return null;
  if (slot === "banner") return pictureBlob(shown.collection.banner);
  const key = slot.startsWith("work/") ? slot.slice(5) : null;
  const activity = key ? named(records.activities.find((entry) => entry.key === key)?.record ?? null, ACTIVITY) : null;
  return activity ? pictureBlob(activity.image) : null;
}

/** The rights record an activity points to: where it is and the version the activity names. */
function rightsReference(activity: Record<string, unknown>): { uri: string; did: string; rkey: string; cid: string } | null {
  const reference = object(activity.rights);
  const target = recordUri(reference?.uri, RIGHTS);
  return target && typeof reference?.cid === "string"
    ? { ...target, rkey: target.uri.slice(target.uri.lastIndexOf("/") + 1), cid: reference.cid } : null;
}

/** The identity an activity gives one contributor, where it wrote it inline: an account's DID, a handle or a name. */
const contributorIdentity = (entry: unknown): string | null => {
  const identity = object(object(entry)?.contributorIdentity)?.identity;
  return typeof identity === "string" && identity.trim() ? identity.trim() : null;
};
const contributorEntries = (activity: Record<string, unknown>): unknown[] =>
  Array.isArray(activity.contributors) ? activity.contributors.slice(0, 50) : [];

/** An identity that is an address for software, such as a DID in any case or a link, and no name to show. */
const machineAddress = /^(?:did:|[a-z][a-z0-9+.-]{0,30}:\/\/)/iu;

/**
 * Who an activity says did the work, by the name on their public Certified profile or as the record wrote it, which
 * may be a handle. An account whose profile was not read, or has no name, is left out, since its DID is no name. Where the
 * publisher alone is named, with no role, the list is left out: the page already says who shares the project.
 */
function contributorsOf(activity: Record<string, unknown>, records: ProjectRecords, publisherName: string | undefined) {
  const people: PublicInitiativeContributor[] = [];
  let beyondPublisher = false;
  for (const entry of contributorEntries(activity)) {
    const identity = contributorIdentity(entry);
    if (!identity) continue;
    const name = identity === records.publisher ? publisherName
      : PROJECT_DID.test(identity) ? line(named(records.profiles?.get(identity) ?? null, PROFILE)?.displayName, CONTRIBUTOR_TEXT_MAX)
        : machineAddress.test(identity) ? undefined : line(identity, CONTRIBUTOR_TEXT_MAX);
    if (!name || people.some((person) => person.name.toLocaleLowerCase() === name.toLocaleLowerCase())) continue;
    const role = line(object(object(entry)?.contributionDetails)?.role, CONTRIBUTOR_TEXT_MAX);
    if (identity !== records.publisher || role) beyondPublisher = true;
    people.push({ name, ...(role ? { role } : {}) });
    if (people.length === CONTRIBUTORS_MAX) break;
  }
  return beyondPublisher ? people : [];
}

const words = (blocks: readonly AboutBlock[]) => blocks.map(({ text }) => text).join("\n").toLocaleLowerCase();

/**
 * A public initiative's detail from its records. A collection that is not a public project, or a publisher whose
 * organization is no longer public, gives nothing, so a page shows only what the index already holds.
 */
export function projectDetail(records: ProjectRecords): ProjectDetail {
  const shown = publicProject(records);
  if (!shown) return NO_PROJECT_DETAIL;
  const { collection, organization, profile } = shown;

  const described = descriptionBlocks(collection.description);
  const short = line(collection.shortDescription, ABOUT_TEXT_MAX);
  const about = bounded([...short && !said(short, described) ? [{ kind: "paragraph" as const, text: short }] : [], ...described],
    ABOUT_BLOCKS_MAX, ABOUT_TOTAL_MAX);

  const languages = [...new Set((Array.isArray(collection.langs) ? collection.langs.slice(0, LANGUAGES_MAX) : [])
    .map(languageTag).filter((tag): tag is string => tag !== null))];

  const projectTitle = typeof collection.title === "string" ? collection.title.trim().toLocaleLowerCase() : "";
  const publisherName = line(profile?.displayName, CONTRIBUTOR_TEXT_MAX);
  const works: PublicInitiativeWork[] = [];
  const banner = pictureBlob(collection.banner);
  const pictures = new Set(banner ? [banner] : []);
  for (const { key, record } of records.activities.slice(0, WORKS_MAX)) {
    const activity = named(record, ACTIVITY);
    if (!activity) continue;
    const title = line(activity.title, 256);
    const summary = line(activity.shortDescription, ABOUT_TEXT_MAX);
    // A long description that repeats the project's own adds nothing.
    const long = bounded(descriptionBlocks(activity.description), WORK_ABOUT_BLOCKS_MAX, WORK_ABOUT_TOTAL_MAX);
    const workAbout = long.length && words(long) !== words(about) && !(long.length === 1 && summary && opening(long[0]!.text) === opening(summary))
      ? long : [];
    const startDate = date(activity.startDate), endDate = date(activity.endDate);
    const contributors = contributorsOf(activity, records, publisherName);
    const reference = rightsReference(activity);
    const rights = reference ? line(named(records.rights?.get(reference.uri) ?? null, RIGHTS)?.rightsName, RIGHTS_NAME_MAX) : undefined;
    const blob = pictureBlob(activity.image);
    const image = blob ? workImageSlot(key) : null;
    const repeats = !!blob && pictures.has(blob);
    if (blob) pictures.add(blob);
    const work: PublicInitiativeWork = {
      ...(title && title.toLocaleLowerCase() !== projectTitle ? { title } : {}),
      ...(summary && !said(summary, about) && !said(summary, workAbout) && (!short || opening(short) !== opening(summary)) ? { summary } : {}),
      ...(workAbout.length ? { about: workAbout } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate && (!startDate || endDate >= startDate) ? { endDate } : {}),
      ...(contributors.length ? { contributors } : {}),
      ...(rights ? { rights } : {}),
      ...(image ? { image, ...(repeats ? { imageRepeats: true as const } : {}) } : {}),
    };
    if (Object.keys(work).length) works.push(work);
  }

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
    ...(works.length ? { works } : {}),
    ...(banner ? { banner: true as const } : {}),
    ...(publisherAbout.length ? { publisherAbout } : {}),
    ...(founded ? { founded } : {}),
  };
}

type Repo = Extract<Awaited<ReturnType<CertifiedProjectProvider["openRepo"]>>, { ok: true }>["value"];
type Read = Awaited<ReturnType<Repo["read"]>>;
const valueOf = (read: Read | null) => read?.ok ? read.value.value : null;

/** Waits for work until `at` on the reader's clock; work that is later counts as not read. */
function waiter(at: number, now: () => number) {
  const remaining = at - now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(remaining, 0)); });
  return {
    open: () => at > now(),
    wait: <T>(work: Promise<T>): Promise<T | null> => Promise.race([work.catch(() => null), late]),
    done: () => clearTimeout(timer),
  };
}

/** The most rights records and contributor profiles one page reads from repositories other than the project's. */
const RIGHTS_READS_MAX = 2;
const PROFILE_READS_MAX = 6;

/**
 * Reads a project's records through the Certified read boundary, in three steps. First the collection and the
 * organization together, from the publisher's own repository, which everything else depends on. Then its profile
 * and the collection's own activities, which wait at most `activityWaitMs` from the start. Last what those activities point to, which
 * waits at most `referenceWaitMs` from the start: the rights record each names, at the version it names, and the
 * profile of each contributor it names by account. A slow or missing record costs only its own part, and a
 * repository on a server the boundary does not read is left unread.
 */
export function readProjectDetail(provider: Pick<CertifiedProjectProvider, "openRepo">, options: {
  activityWaitMs?: number; referenceWaitMs?: number; now?: () => number;
} = {}): ProjectDetailReader {
  const now = options.now ?? Date.now;
  const activityWaitMs = options.activityWaitMs ?? 1_200;
  const referenceWaitMs = options.referenceWaitMs ?? 1_700;
  return async (uri, signal) => {
    const started = now();
    const { did } = parseProjectUri(uri);
    const rkey = uri.slice(uri.lastIndexOf("/") + 1);
    const repo = await provider.openRepo(did, signal);
    if (!repo.ok) return NO_PROJECT_DETAIL;
    const second = waiter(started + activityWaitMs, now);
    const profile = second.wait(repo.value.read(PROFILE, "self"));
    const [collection, organization] = await Promise.all([
      repo.value.read(PROJECT_COLLECTION, rkey), repo.value.read(ORGANIZATION, "self"),
    ]);
    // An organization that could not be read is not known to be public, so nothing live is shown.
    if (!organization.ok && organization.code !== "not_found") { second.done(); return NO_PROJECT_DETAIL; }
    const records: ProjectRecords & { rights: Map<string, Record<string, unknown>>; profiles: Map<string, Record<string, unknown>> } = {
      publisher: did, collection: valueOf(collection), organization: valueOf(organization), profile: null,
      activities: [], rights: new Map(), profiles: new Map(),
    };
    const keys = ownActivityKeys(records.collection, did);
    if (keys.length && second.open()) {
      const read = await Promise.all(keys.map((key) => second.wait(repo.value.read(ACTIVITY, key))));
      records.activities = keys.map((key, index) => ({ key, record: valueOf(read[index] ?? null) }));
    }
    records.profile = valueOf(await profile);
    second.done();

    const activities = records.activities.map(({ record }) => named(record, ACTIVITY))
      .filter((activity): activity is Record<string, unknown> => activity !== null);
    const references = [...new Map(activities.flatMap((activity) => rightsReference(activity) ?? [])
      .map((reference) => [reference.uri, reference])).values()].slice(0, RIGHTS_READS_MAX);
    const accounts = [...new Set(activities.flatMap(contributorEntries).flatMap((entry) => contributorIdentity(entry) ?? [])
      .filter((identity) => identity !== did && PROJECT_DID.test(identity)))].slice(0, PROFILE_READS_MAX);
    const third = waiter(started + referenceWaitMs, now);
    if ((references.length || accounts.length) && third.open()) {
      const from = async (owner: string): Promise<Repo | null> => {
        if (owner === did) return repo.value;
        const other = await provider.openRepo(owner, signal);
        return other.ok ? other.value : null;
      };
      await Promise.all([
        ...references.map((reference) => third.wait((async () => {
          const read = await (await from(reference.did))?.read(RIGHTS, reference.rkey);
          if (read?.ok && read.value.cid === reference.cid) records.rights.set(reference.uri, read.value.value);
        })())),
        ...accounts.map((account) => third.wait((async () => {
          const value = valueOf(await (await from(account))?.read(PROFILE, "self") ?? null);
          if (value) records.profiles.set(account, value);
        })())),
      ]);
    }
    third.done();
    // What arrives after the wait is not used: the answer is made from a copy taken now.
    return projectDetail({ ...records, rights: new Map(records.rights), profiles: new Map(records.profiles) });
  };
}

/** One of a project's pictures, as bytes and the kind its own bytes say it is. */
export type ProjectPicture = { bytes: Uint8Array<ArrayBuffer>; type: "image/jpeg" | "image/png" | "image/webp" };
/** Reads the picture a slot names for a project, or null where there is none a page may show. May reject. */
export type ProjectPictureReader = (uri: string, slot: string, signal: AbortSignal) => Promise<ProjectPicture | null>;

/**
 * Reads one picture of a public project from its publisher's own repository (DL-161). The blob is the one the
 * project's own record names for that slot, read afresh, so an address cannot name any other blob, and a project
 * that is no longer public has no pictures. A work's picture is read only for an activity the collection lists
 * from its own repository. The bytes must be a JPEG, PNG or WebP picture whatever the record says they are.
 */
export function readProjectPicture(provider: Pick<CertifiedProjectProvider, "openRepo">): ProjectPictureReader {
  return async (uri, slot, signal) => {
    const { did } = parseProjectUri(uri);
    const rkey = uri.slice(uri.lastIndexOf("/") + 1);
    const repo = await provider.openRepo(did, signal);
    if (!repo.ok) return null;
    const [collection, organization] = await Promise.all([repo.value.read(PROJECT_COLLECTION, rkey), repo.value.read(ORGANIZATION, "self")]);
    // An organization that could not be read is not known to be public, so nothing is shown.
    if (!organization.ok && organization.code !== "not_found") return null;
    const records: ProjectRecords = {
      publisher: did, collection: valueOf(collection), organization: valueOf(organization), profile: null, activities: [],
    };
    const key = slot.startsWith("work/") ? slot.slice(5) : null;
    if (key) {
      if (!ownActivityKeys(records.collection, did).includes(key)) return null;
      records.activities = [{ key, record: valueOf(await repo.value.read(ACTIVITY, key)) }];
    }
    const blob = projectPictureBlob(records, slot);
    if (!blob) return null;
    const read = await repo.value.blob(blob, IMAGE_MAX_BYTES);
    const type = read.ok ? pictureType(read.value) : null;
    return read.ok && type ? { bytes: read.value, type } : null;
  };
}
