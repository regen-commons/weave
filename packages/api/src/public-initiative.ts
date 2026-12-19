// GET /api/public-initiative?uri=<project AT URI> answers one public initiative for signed-out visitors: the
// project the public list shows at that address, with only the needs and offers Weave published to its public
// repository and confirmed by reading them back. Until WEAVE_PUBLIC_PROJECTS_ENABLED=true and
// WEAVE_INDEX_DATABASE_URL are set it answers `{ status: "off" }`, as the public list answers an `off` page.
// Nothing is cached, in the browser or the CDN, so a withdrawal or an expiry is gone from the next answer.
//
// GET /api/public-initiative?uri=<project AT URI>&image=<slot> answers one of that project's pictures (DL-161):
// its banner, or the picture of one of its own activities. Weave reads the blob the project's own record names
// from its publisher's repository and passes the bytes on, so a page loads pictures from Weave alone and a
// visitor's browser never calls the publisher's server. A browser may keep a picture for an hour.
import { record } from "./account-contract.ts";
import { createCertifiedProjectProvider } from "./certified-project-provider.ts";
import {
  NO_PROJECT_DETAIL, readProjectDetail, readProjectPicture, type ProjectDetail, type ProjectDetailReader, type ProjectPictureReader,
} from "./project-detail.ts";
import { indexDatabaseOptions } from "./project-index-db.ts";
import { parseProjectUri } from "./project-uri.ts";
import {
  isPublicInitiativeLink, parseAboutBlocks, parseFounded, parseLanguages, parsePublicInitiative, parsePublicInitiativeImageQuery,
  parsePublicInitiativeQuery, parsePublicInitiativeWorks, parsePublicSupportListing, parsePublisherAbout,
  PUBLIC_INITIATIVE_LISTINGS_MAX, PUBLISHER_LINKS_MAX,
  type PublicInitiative, type PublicInitiativeLink, type PublicInitiativeOff, type PublicSupportListing,
} from "./public-initiative-contract.ts";
import { connectPublicInitiativeReader, type PublicInitiativeReader, type StoredInitiative } from "./public-initiative-store.ts";
import {
  isOrganizationType, isProjectLabel, isWorkScope, ORGANIZATION_TYPES_MAX, organizationTypeOf, projectPassages, WORK_SCOPES_MAX,
} from "./public-projects-contract.ts";
import { parseSupportListing } from "./support-publication.ts";

/**
 * The read has a 4 s statement timeout, but a database that stops answering never times a statement out.
 * A read still running after this long fails, so visitors get a quick 503 instead of a hanging page.
 */
const LOAD_TIMEOUT_MS = 5_000;
/**
 * The project's detail and the publisher's links are read live and are optional: a slower read leaves them out
 * rather than delaying the page. The activity, read last, waits less, so a slow one costs only its dates.
 */
const DETAIL_TIMEOUT_MS = 2_000;
const ACTIVITY_WAIT_MS = 1_200;
const REFERENCE_WAIT_MS = 1_700;
/** A picture is read whole before it is passed on. One that takes longer than this is not shown. */
const PICTURE_TIMEOUT_MS = 8_000;
/**
 * A picture's own headers. A browser may keep it for an hour, so one taken down can still show there for that
 * long; no shared cache keeps it. It is served as the picture its bytes are, to be drawn by Weave's pages only.
 */
const PICTURE_HEADERS = {
  "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline",
  "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin",
};
/** Every answer, error or not: no browser or CDN copy can outlive a withdrawal. */
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const UNAVAILABLE = { error: "public_initiative_unavailable" };

function respond(status: number, body: unknown) {
  return Response.json(body, { status, headers: { ...HEADERS, ...(status === 405 ? { Allow: "GET" } : {}) } });
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("timeout")), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * The detail a page may add from the project's live records, or none when they cannot be read in time. Each part is
 * checked on its own, so one the page may not show is left out without the rest. Never an error.
 */
async function liveDetail(read: ProjectDetailReader | null, uri: string, request: Request, ms: number): Promise<ProjectDetail> {
  if (!read) return NO_PROJECT_DETAIL;
  const stop = new AbortController();
  try {
    const value = record(await within(read(uri, AbortSignal.any([request.signal, stop.signal, AbortSignal.timeout(ms)])), ms));
    const links: PublicInitiativeLink[] = [];
    for (const link of Array.isArray(value.links) ? value.links : []) {
      if (isPublicInitiativeLink(link) && !links.some(({ url }) => url === link.url)) links.push({ label: link.label, url: link.url });
      if (links.length === PUBLISHER_LINKS_MAX) break;
    }
    const part = <T>(field: unknown, parse: (input: unknown) => T): T | undefined => {
      if (field === undefined) return undefined;
      try { return parse(field); } catch { return undefined; }
    };
    const about = part(value.about, parseAboutBlocks);
    const languages = part(value.languages, parseLanguages);
    const works = part(value.works, parsePublicInitiativeWorks);
    const banner = value.banner === true ? true as const : undefined;
    const publisherAbout = part(value.publisherAbout, parsePublisherAbout);
    const founded = part(value.founded, parseFounded);
    return {
      links, ...(about ? { about } : {}), ...(languages ? { languages } : {}), ...(works ? { works } : {}),
      ...(banner ? { banner } : {}),
      ...(publisherAbout ? { publisherAbout } : {}), ...(founded ? { founded } : {}),
    };
  } catch {
    return NO_PROJECT_DETAIL;
  } finally {
    stop.abort();
  }
}

/**
 * The project as the index holds it, for exactly the address asked for. The name, words, dates and source
 * must be sound or the answer fails; a publisher, place or kind the app would refuse is left out, as the
 * public list leaves it out.
 */
function projectOf(value: unknown, uri: string) {
  const o = record(value);
  if (o.uri !== uri || !Array.isArray(o.passages) || !o.passages.every((passage) => typeof passage === "string"))
    throw Error("invalid_stored_project");
  return {
    uri, name: o.name, description: projectPassages({ passages: o.passages as string[] }),
    focus: [...new Set(Array.isArray(o.workScopes) ? o.workScopes.filter(isWorkScope) : [])].slice(0, WORK_SCOPES_MAX),
    organizationTypes: [...new Set(Array.isArray(o.organizationTypes)
      ? o.organizationTypes.filter(isOrganizationType).map(organizationTypeOf) : [])].slice(0, ORGANIZATION_TYPES_MAX),
    ...(isProjectLabel(o.publisher) ? { publisher: o.publisher } : {}),
    ...(isProjectLabel(o.place) ? { place: o.place } : {}),
    sharedAt: o.sharedAt, checkedAt: o.checkedAt, sourceUrl: o.sourceUrl,
  };
}

const newestFirst = (a: PublicSupportListing, b: PublicSupportListing) =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0);

/**
 * The listings to show, checked again here whatever the store returned: each must be a valid open listing
 * record under the draft Lexicon, name exactly this project, be of the kind it is filed as, sit in the
 * project's own repository and not have expired by `at`. Any that fails is left out, not the whole answer.
 */
function currentListings(value: unknown, uri: string, at: number) {
  if (!Array.isArray(value)) throw Error("invalid_stored_listings");
  const did = parseProjectUri(uri).did;
  const needs: PublicSupportListing[] = [], offers: PublicSupportListing[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    try {
      const row = record(item);
      const listing = parseSupportListing(row.record);
      if (row.kind !== listing.kind || listing.projectUri !== uri
        || (listing.expiresAt !== undefined && Date.parse(listing.expiresAt) <= at)) continue;
      const shown = parsePublicSupportListing({
        uri: row.uri, cid: row.cid, title: listing.title, description: listing.description ?? null,
        capitalForms: listing.capitalForms, createdAt: listing.createdAt, updatedAt: listing.updatedAt ?? null,
        expiresAt: listing.expiresAt ?? null,
      }, did);
      if (seen.has(shown.uri)) continue;
      seen.add(shown.uri);
      (listing.kind === "need" ? needs : offers).push(shown);
    } catch { /* Not a listing this page may show, so it is left out. */ }
  }
  return {
    needs: needs.sort(newestFirst).slice(0, PUBLIC_INITIATIVE_LISTINGS_MAX),
    offers: offers.sort(newestFirst).slice(0, PUBLIC_INITIATIVE_LISTINGS_MAX),
  };
}

/**
 * Serves one public initiative. It needs no session and sets no cookie. Errors carry a stable code only,
 * never a database or provider message, and nothing is logged.
 */
export function createPublicInitiative(options: {
  /** null while the public list is not switched on. A connection failure rejects. */
  reader(): Promise<PublicInitiativeReader | null>;
  /**
   * null when Weave has no Certified read boundary configured: the page then shows what the index holds, with no
   * publisher links and no detail read live.
   */
  detail(): ProjectDetailReader | null;
  /** null when Weave has no Certified read boundary configured: no project then has a picture. */
  picture?(): ProjectPictureReader | null;
  now?: () => number;
  loadTimeoutMs?: number;
  detailTimeoutMs?: number;
}) {
  const now = options.now ?? Date.now;
  const loadTimeoutMs = options.loadTimeoutMs ?? LOAD_TIMEOUT_MS;
  const detailTimeoutMs = options.detailTimeoutMs ?? DETAIL_TIMEOUT_MS;
  return async (request: Request): Promise<Response> => {
    if (request.method !== "GET") return respond(405, { error: "method_not_allowed" });
    const url = new URL(request.url);
    const slot = url.searchParams.has("image");
    let uri: string, image: string | null = null;
    try {
      if (slot) ({ uri, slot: image } = parsePublicInitiativeImageQuery(url));
      else uri = parsePublicInitiativeQuery(url);
    } catch { return respond(400, { error: "invalid_uri" }); }
    let stored: StoredInitiative | null;
    try {
      const reader = await options.reader();
      // With the public list off there is no project to show, so there is no picture either.
      if (!reader) return image ? respond(404, { error: "not_found" }) : respond(200, { status: "off" } satisfies PublicInitiativeOff);
      stored = await within(reader.load(uri), loadTimeoutMs);
    } catch {
      return respond(503, UNAVAILABLE);
    }
    if (!stored) return respond(404, { error: "not_found" });
    if (image) {
      // Only a project the public list shows has pictures, and each is read from its own record every time.
      const read = options.picture?.() ?? null;
      if (!read) return respond(404, { error: "not_found" });
      const stop = new AbortController();
      try {
        const picture = await within(read(uri, image, AbortSignal.any([request.signal, stop.signal, AbortSignal.timeout(PICTURE_TIMEOUT_MS)])), PICTURE_TIMEOUT_MS);
        if (!picture) return respond(404, { error: "not_found" });
        return new Response(picture.bytes, { status: 200, headers: { ...PICTURE_HEADERS, "Content-Type": picture.type } });
      } catch {
        return respond(503, UNAVAILABLE);
      } finally {
        stop.abort();
      }
    }
    let project: ReturnType<typeof projectOf>;
    try { project = projectOf(stored.project, uri); } catch { return respond(503, UNAVAILABLE); }
    let detail = NO_PROJECT_DETAIL;
    try { detail = await liveDetail(options.detail(), uri, request, detailTimeoutMs); } catch { /* None. */ }
    const { links, ...more } = detail;
    // Expiry is judged when the answer is made, after the slowest read.
    const at = now();
    let answer: PublicInitiative;
    try {
      const parsed = parsePublicInitiative({
        project: { ...project, publisherLinks: links, ...more }, ...currentListings(stored.listings, uri, at),
        checkedAt: new Date(at).toISOString(),
      });
      if ("status" in parsed) throw Error("invalid_public_initiative");
      answer = parsed;
    } catch {
      return respond(503, UNAVAILABLE);
    }
    return respond(200, answer);
  };
}

let reader: Promise<PublicInitiativeReader> | undefined;
function currentReader(): Promise<PublicInitiativeReader | null> {
  const url = process.env.WEAVE_INDEX_DATABASE_URL;
  if (process.env.WEAVE_PUBLIC_PROJECTS_ENABLED !== "true" || !url) return Promise.resolve(null);
  const current = reader ??= connectPublicInitiativeReader(url, indexDatabaseOptions(process.env));
  // A failed connection is retried by a later request instead of being kept.
  return current.catch((error: unknown) => {
    if (reader === current) reader = undefined;
    throw error;
  });
}

/** The Certified read boundary for public records, or null where it is not configured. */
function publicProvider(timeoutMs: number) {
  const groupServiceOrigin = process.env.WEAVE_CERTIFIED_GROUP_ORIGIN;
  const groupPdsOrigin = process.env.WEAVE_CERTIFIED_GROUP_PDS_ORIGIN;
  if (!groupServiceOrigin || !groupPdsOrigin) return null;
  return createCertifiedProjectProvider({
    groupServiceOrigin, groupPdsOrigin, timeoutMs,
    pdsOrigins: process.env.WEAVE_CERTIFIED_PROJECT_PDS_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean),
    // A public record is read with no one's authority, so no service token is ever minted here.
    serviceAuth: async () => null,
  });
}

let detail: ProjectDetailReader | null | undefined;
function currentDetail(): ProjectDetailReader | null {
  if (detail !== undefined) return detail;
  try {
    const provider = publicProvider(DETAIL_TIMEOUT_MS);
    detail = provider ? readProjectDetail(provider, { activityWaitMs: ACTIVITY_WAIT_MS, referenceWaitMs: REFERENCE_WAIT_MS }) : null;
  } catch {
    detail = null;
  }
  return detail;
}

let picture: ProjectPictureReader | null | undefined;
function currentPicture(): ProjectPictureReader | null {
  if (picture !== undefined) return picture;
  try {
    const provider = publicProvider(PICTURE_TIMEOUT_MS);
    picture = provider ? readProjectPicture(provider) : null;
  } catch {
    picture = null;
  }
  return picture;
}

export const GET = createPublicInitiative({ reader: currentReader, detail: currentDetail, picture: currentPicture });
