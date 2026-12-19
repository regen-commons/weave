// GET /api/public-initiative?uri=<project AT URI>: one public initiative, a Certified project the public list
// shows, with its current public needs and offers. Shared by the handler, which parses requests and checks
// what it answers, and the app, which parses answers. Free of Node APIs so the app can import it.
import { CAPITALS } from "./account-contract.ts";
import {
  isOrganizationType, isProjectLabel, isWorkScope, ORGANIZATION_TYPES_MAX, PROJECT_SOURCE_ORIGIN, projectSlug, WORK_SCOPES_MAX,
} from "./public-projects-contract.ts";

export const PUBLIC_INITIATIVE_PATH = "/api/public-initiative";
/** Where the app asks for one public initiative by its project's address. */
export const publicInitiativeUrl = (uri: string) => `${PUBLIC_INITIATIVE_PATH}?${new URLSearchParams({ uri })}`;
/** Where a page loads one of a public initiative's pictures from: Weave's own address, never the publisher's server. */
export const publicInitiativeImageUrl = (uri: string, image: string) => `${PUBLIC_INITIATIVE_PATH}?${new URLSearchParams({ uri, image })}`;

/** The record collection Weave publishes needs and offers to, as the draft Lexicon names it. */
export const SUPPORT_LISTING_COLLECTION = "com.regencommons.weave.supportListing";
/** The most passages of a project's own words the index keeps: five from each description field. */
export const PUBLIC_INITIATIVE_PASSAGES_MAX = 10;
/** The most needs, and the most offers, one answer carries. A saved card holds five of each. */
export const PUBLIC_INITIATIVE_LISTINGS_MAX = 50;
/** The most links a publisher's organization contributes, as a card keeps them. */
export const PUBLISHER_LINKS_MAX = 6;
/** The longest link label: an organization's own label is at most 80 characters, and a hostname at most 253. */
const LINK_LABEL_MAX = 253;

/** The most blocks of a project's own words a page shows, and the most characters in one block and in all of them. */
export const ABOUT_BLOCKS_MAX = 80;
export const ABOUT_TEXT_MAX = 3_000;
export const ABOUT_TOTAL_MAX = 30_000;
/** The most paragraphs of the publisher's words about itself, and the most characters in all of them. */
export const PUBLISHER_ABOUT_MAX = 6;
export const PUBLISHER_ABOUT_TOTAL_MAX = 3_000;
/** The most languages a Certified record names for its words. */
export const LANGUAGES_MAX = 3;
const WORK_TITLE_MAX = 256;
/** The most pieces of work a page shows, and the most blocks and characters of one's long description. */
export const WORKS_MAX = 3;
export const WORK_ABOUT_BLOCKS_MAX = 40;
export const WORK_ABOUT_TOTAL_MAX = 10_000;
/** The most contributors a page names for one piece of work, and the longest name, role and rights name. */
export const CONTRIBUTORS_MAX = 8;
export const CONTRIBUTOR_TEXT_MAX = 100;
export const RIGHTS_NAME_MAX = 100;
/**
 * The largest picture Weave passes on from a project's repository. A function's answer cannot be larger, and
 * nothing resizes a picture on the way.
 */
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
/** A record key a picture's address may name: an activity of the project's own. */
const WORK_KEY = /^[A-Za-z0-9._~-]{1,64}$/u;
/**
 * Which of a project's pictures an address asks for (DL-161): its banner, or the picture of one of its own
 * activities, by record key. The address never names a blob; the server finds it in the project's own record.
 */
export const isImageSlot = (value: unknown): value is string =>
  typeof value === "string" && (value === "banner" || (value.startsWith("work/") && WORK_KEY.test(value.slice(5))));
export const workImageSlot = (key: string): string | null => WORK_KEY.test(key) ? `work/${key}` : null;

/** A web address on the publisher's Certified organization record, with the words to show for it. */
export type PublicInitiativeLink = { label: string; url: string };
/**
 * One block of a project's own words, in the order its record lays them out: a heading it wrote, a paragraph, or
 * an item of a list. Plain text only: no markup, and no sentence with an email address or a phone number.
 */
export type AboutBlock = { kind: "heading" | "paragraph" | "item"; text: string };
/** Someone a piece of work names as a contributor: the name on their public Certified profile, or as the record wrote it. */
export type PublicInitiativeContributor = { name: string; role?: string };
/** One piece of work, as one of the project's own activity records describes it, where it adds to the project's own words. */
export type PublicInitiativeWork = {
  /** The activity's name, where it is not the project's. */
  title?: string;
  /** The activity's short description, where the project's words do not already say it. */
  summary?: string;
  /** The activity's long description, as blocks of plain text. */
  about?: AboutBlock[];
  startDate?: string;
  endDate?: string;
  /** Who did the work, beyond the publisher alone. */
  contributors?: PublicInitiativeContributor[];
  /** The name of the rights record the activity points to. */
  rights?: string;
  /** The slot of the activity's picture, for `publicInitiativeImageUrl`. */
  image?: string;
  /** Set where that picture is also the banner's or an earlier piece of work's, so a page that shows both shows it once. */
  imageRepeats?: true;
};
export type PublicInitiativeProject = {
  uri: string;
  name: string;
  /** Every public passage of the project's own words, in reading order, each said once: the fuller description. */
  description: string[];
  /** The kinds of work the project's own activity names, as work scope keys. */
  focus: string[];
  /** The kinds of group the publisher's organization says it is. */
  organizationTypes: string[];
  /** The display name on the publisher's Certified profile. Absent when it has none. */
  publisher?: string;
  /** Where it is, as its publisher labelled the place. */
  place?: string;
  /**
   * Read live from the publisher's organization record. Empty when it has none, or when it could not be read
   * in time.
   */
  publisherLinks: PublicInitiativeLink[];
  /**
   * All of the project's own words, read live from its record with its headings and lists (DL-159). Absent when
   * the record could not be read in time; the page then shows `description`.
   */
  about?: AboutBlock[];
  /** The languages the project's record says its words are in, as language tags such as `pt-BR`. */
  languages?: string[];
  /** The project's own pieces of work, in its order, at most `WORKS_MAX`. */
  works?: PublicInitiativeWork[];
  /** Whether the project's record holds a banner picture a page may show (DL-161). */
  banner?: true;
  /** What the publisher says about itself on its Certified organization or profile, as paragraphs. */
  publisherAbout?: string[];
  /** When the publisher's organization says it was founded. */
  founded?: string;
  /** When the project was shared on Certified. */
  sharedAt: string;
  /** When Weave last read the project. */
  checkedAt: string;
  sourceUrl: string;
};
/** One need or offer Weave published to the project's public repository and confirmed by reading it back. */
export type PublicSupportListing = {
  /** The listing's public AT URI, in the project's own repository. */
  uri: string;
  /** The version Weave read back. */
  cid: string;
  title: string;
  description: string | null;
  /** The forms of capital that apply. Order has no meaning. */
  capitalForms: string[];
  createdAt: string;
  updatedAt: string | null;
  /** Its optional end. An answer never carries one that has passed. */
  expiresAt: string | null;
};
export type PublicInitiative = {
  project: PublicInitiativeProject;
  /** Newest first. */
  needs: PublicSupportListing[];
  /** Newest first. */
  offers: PublicSupportListing[];
  /** When this answer was read. */
  checkedAt: string;
};
/** The public list is not switched on here, so there is no public initiative to show and no error either. */
export type PublicInitiativeOff = { status: "off" };
export type PublicInitiativeAnswer = PublicInitiative | PublicInitiativeOff;
export const isPublicInitiativeOff = (answer: PublicInitiativeAnswer): answer is PublicInitiativeOff => "status" in answer;

/**
 * Accepts exactly one parameter, `uri`, naming a project the way a public initiative's Weave address does:
 * a 24-character PLC account, the project collection and a 13-character timestamp key. Anything else,
 * including a `did:web` account or another collection, has no public initiative page.
 */
export function parsePublicInitiativeQuery(url: URL): string {
  const keys = [...url.searchParams.keys()];
  const uri = url.searchParams.get("uri");
  if (keys.length !== 1 || keys[0] !== "uri" || uri === null || projectSlug(uri) === null) throw Error("invalid_uri");
  return uri;
}

/** The project and the picture slot an image address names. Throws on anything else. */
export function parsePublicInitiativeImageQuery(url: URL): { uri: string; slot: string } {
  const keys = [...url.searchParams.keys()].sort();
  const uri = url.searchParams.get("uri"), slot = url.searchParams.get("image");
  if (keys.length !== 2 || keys[0] !== "image" || keys[1] !== "uri" || uri === null || projectSlug(uri) === null || !isImageSlot(slot))
    throw Error("invalid_uri");
  return { uri, slot };
}

const fail = (): never => { throw Error("invalid_public_initiative"); };
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
const controls = /[\p{Cc}\p{Cf}]/u;
const labelBreaks = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
function text(value: unknown, max: number): string {
  return typeof value === "string" && value.trim() && value.length <= max && !controls.test(value) ? value : fail();
}
function isoDate(value: unknown): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/u.test(value) && Number.isFinite(Date.parse(value)) ? value : fail();
}
/** A record's own date, as the Lexicon's datetime fields carry it in UTC. */
function recordDate(value: unknown): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(value)
    && Number.isFinite(Date.parse(value)) ? value : fail();
}
const graphemes = new Intl.Segmenter();
const bytes = new TextEncoder();
/** Lexicon text: within its grapheme and byte bounds, with no lone surrogate. */
function lexiconText(value: unknown, maxGraphemes: number, maxBytes: number): string {
  if (typeof value !== "string" || /\p{Surrogate}/u.test(value) || bytes.encode(value).length > maxBytes) return fail();
  let count = 0;
  for (const _ of graphemes.segment(value)) if (++count > maxGraphemes) return fail();
  return value;
}
function list<T>(value: unknown, max: number, item: (entry: unknown) => T): T[] {
  return Array.isArray(value) && value.length <= max ? value.map(item) : fail();
}
function unique<T>(items: T[], key: (item: T) => string = String): T[] {
  return new Set(items.map(key)).size === items.length ? items : fail();
}

/** A publisher link as a page may show it: an http or https address without credentials, and a one-line label. */
export function isPublicInitiativeLink(value: unknown): value is PublicInitiativeLink {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { label, url } = value as Record<string, unknown>;
  if (typeof label !== "string" || label !== label.trim() || !label || [...label].length > LINK_LABEL_MAX
    || labelBreaks.test(label) || /\p{Surrogate}/u.test(label)) return false;
  if (typeof url !== "string" || url.length > 2048 || /[\s\p{Cc}]/u.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
  } catch { return false; }
}

/** A language tag a page may put in `lang`, in its canonical form, or null. */
export function languageTag(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 35 || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/u.test(value)) return null;
  try { return Intl.getCanonicalLocales(value)[0] ?? null; } catch { return null; }
}

const ABOUT_KINDS: readonly AboutBlock["kind"][] = ["heading", "paragraph", "item"];
/** A project's own words as blocks. Throws on anything a page may not show. */
export function parseAboutBlocks(value: unknown, maxBlocks = ABOUT_BLOCKS_MAX, maxTotal = ABOUT_TOTAL_MAX): AboutBlock[] {
  const blocks = list(value, maxBlocks, (entry) => {
    const o = object(entry);
    const kind = ABOUT_KINDS.find((known) => known === o.kind) ?? fail();
    return { kind, text: text(o.text, ABOUT_TEXT_MAX) };
  });
  return blocks.reduce((total, { text: words }) => total + words.length, 0) <= maxTotal && blocks.length ? blocks : fail();
}

/** One activity's part of a page. Throws on anything a page may not show. */
export function parsePublicInitiativeWork(value: unknown): PublicInitiativeWork {
  const o = object(value);
  const work: PublicInitiativeWork = {
    ...(o.title === undefined ? {} : { title: text(o.title, WORK_TITLE_MAX) }),
    ...(o.summary === undefined ? {} : { summary: text(o.summary, ABOUT_TEXT_MAX) }),
    ...(o.about === undefined ? {} : { about: parseAboutBlocks(o.about, WORK_ABOUT_BLOCKS_MAX, WORK_ABOUT_TOTAL_MAX) }),
    ...(o.startDate === undefined ? {} : { startDate: isoDate(o.startDate) }),
    ...(o.endDate === undefined ? {} : { endDate: isoDate(o.endDate) }),
    ...(o.contributors === undefined ? {} : { contributors: parseContributors(o.contributors) }),
    ...(o.rights === undefined ? {} : { rights: text(o.rights, RIGHTS_NAME_MAX) }),
    ...(o.image === undefined ? {} : { image: isImageSlot(o.image) && o.image !== "banner" ? o.image : fail() }),
    ...(o.image !== undefined && o.imageRepeats === true ? { imageRepeats: true as const } : {}),
  };
  if (work.startDate && work.endDate && Date.parse(work.endDate) < Date.parse(work.startDate)) return fail();
  return Object.keys(work).length ? work : fail();
}

function parseContributors(value: unknown): PublicInitiativeContributor[] {
  const people = unique(list(value, CONTRIBUTORS_MAX, (entry) => {
    const o = object(entry);
    return { name: text(o.name, CONTRIBUTOR_TEXT_MAX), ...(o.role === undefined ? {} : { role: text(o.role, CONTRIBUTOR_TEXT_MAX) }) };
  }), ({ name }) => name.toLocaleLowerCase());
  return people.length ? people : fail();
}

/** A project's pieces of work, each checked on its own: one a page may not show is left out, not the rest. */
export function parsePublicInitiativeWorks(value: unknown): PublicInitiativeWork[] {
  const works = list(value, WORKS_MAX, (entry) => {
    try { return parsePublicInitiativeWork(entry); } catch { return null; }
  }).filter((work): work is PublicInitiativeWork => work !== null);
  return works.length ? works : fail();
}

/** When a publisher's organization was founded, as a page shows it. Throws on anything else. */
export const parseFounded = (value: unknown): string => isoDate(value);

/** The publisher's words about itself. Throws on anything a page may not show. */
export function parsePublisherAbout(value: unknown): string[] {
  const paragraphs = list(value, PUBLISHER_ABOUT_MAX, (paragraph) => text(paragraph, PUBLISHER_ABOUT_TOTAL_MAX));
  return paragraphs.length && paragraphs.join("").length <= PUBLISHER_ABOUT_TOTAL_MAX ? paragraphs : fail();
}

/** Language tags, each once, in canonical form. Throws on anything else. */
export function parseLanguages(value: unknown): string[] {
  const tags = unique(list(value, LANGUAGES_MAX, (tag) => languageTag(tag) === tag ? tag as string : fail()));
  return tags.length ? tags : fail();
}

/** A part read live, under its name, or nothing where it is absent or not one to show: it never costs the page the rest. */
function optional<K extends string, T>(name: K, value: unknown, parse: (input: unknown) => T): { [P in K]?: T } {
  if (value === undefined) return {};
  try { return { [name]: parse(value) } as { [P in K]?: T }; } catch { return {}; }
}

function project(value: unknown): PublicInitiativeProject {
  const o = object(value);
  const uri = typeof o.uri === "string" && projectSlug(o.uri) !== null ? o.uri : fail();
  let source: URL;
  try { source = new URL(text(o.sourceUrl, 2048)); } catch { return fail(); }
  // A page links only to the public read API the index came from.
  if (source.origin !== PROJECT_SOURCE_ORIGIN || source.username || source.password) return fail();
  const label = (field: unknown) => isProjectLabel(field) ? field : fail();
  return {
    uri, name: text(o.name, 300),
    description: list(o.description, PUBLIC_INITIATIVE_PASSAGES_MAX, (passage) => text(passage, 600)),
    focus: unique(list(o.focus, WORK_SCOPES_MAX, (scope) => isWorkScope(scope) ? scope : fail())),
    organizationTypes: unique(list(o.organizationTypes, ORGANIZATION_TYPES_MAX, (kind) => isOrganizationType(kind) ? kind : fail())),
    ...(o.publisher === undefined ? {} : { publisher: label(o.publisher) }),
    ...(o.place === undefined ? {} : { place: label(o.place) }),
    publisherLinks: unique(list(o.publisherLinks, PUBLISHER_LINKS_MAX,
      (link) => isPublicInitiativeLink(link) ? { label: link.label, url: link.url } : fail()), ({ url }) => url),
    ...optional("about", o.about, (about) => parseAboutBlocks(about)),
    ...optional("languages", o.languages, parseLanguages),
    ...optional("works", o.works, parsePublicInitiativeWorks),
    ...(o.banner === true ? { banner: true as const } : {}),
    ...optional("publisherAbout", o.publisherAbout, parsePublisherAbout),
    ...optional("founded", o.founded, parseFounded),
    sharedAt: isoDate(o.sharedAt), checkedAt: isoDate(o.checkedAt), sourceUrl: source.href,
  };
}

const LISTING_KEY = /^[2-7a-j][2-7a-z]{12}$/u;
const CID = /^b[a-z2-7]{40,100}$/u;
/** One listing, published in the repository of the project whose DID is given. Throws on anything else. */
export function parsePublicSupportListing(value: unknown, did: string): PublicSupportListing {
  const o = object(value);
  const prefix = `at://${did}/${SUPPORT_LISTING_COLLECTION}/`;
  const uri = typeof o.uri === "string" && o.uri.startsWith(prefix) && LISTING_KEY.test(o.uri.slice(prefix.length)) ? o.uri : fail();
  const cid = typeof o.cid === "string" && CID.test(o.cid) ? o.cid : fail();
  const title = lexiconText(o.title, 140, 1400);
  if (!title.trim()) return fail();
  const capitalForms = unique(list(o.capitalForms, 8, (form) => typeof form === "string" && CAPITALS.includes(form) ? form : fail()));
  if (!capitalForms.length) return fail();
  const createdAt = recordDate(o.createdAt);
  const updatedAt = o.updatedAt === null ? null : recordDate(o.updatedAt);
  const expiresAt = o.expiresAt === null ? null : recordDate(o.expiresAt);
  if ((updatedAt !== null && Date.parse(updatedAt) < Date.parse(createdAt))
    || (expiresAt !== null && Date.parse(expiresAt) <= Date.parse(createdAt))) return fail();
  return { uri, cid, title, description: o.description === null ? null : lexiconText(o.description, 600, 6000),
    capitalForms, createdAt, updatedAt, expiresAt };
}

/** Reads an answer: one public initiative, or `off`. Throws on anything else, so a page never shows part of a bad answer. */
export function parsePublicInitiative(value: unknown): PublicInitiativeAnswer {
  const o = object(value);
  if (o.status === "off") return { status: "off" };
  const shown = project(o.project);
  const did = shown.uri.slice(5, shown.uri.indexOf("/", 5));
  const needs = list(o.needs, PUBLIC_INITIATIVE_LISTINGS_MAX, (entry) => parsePublicSupportListing(entry, did));
  const offers = list(o.offers, PUBLIC_INITIATIVE_LISTINGS_MAX, (entry) => parsePublicSupportListing(entry, did));
  unique([...needs, ...offers], ({ uri }) => uri);
  return { project: shown, needs, offers, checkedAt: isoDate(o.checkedAt) };
}
