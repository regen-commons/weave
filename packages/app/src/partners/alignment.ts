import type { PublicInitiative, PublicSupportListing } from "@weave/api/public-initiative-contract";
import { askWords } from "../intake/ask-words.ts";
import type { ProjectSuggestion } from "./certified-suggestions.ts";
import { fitLead, fitStrength, type FitStrength } from "./groups.ts";

type Fit = ProjectSuggestion["fits"][number];

/** One way an initiative and the person's own align: their side, the person's side, and how sure it is (DL-162). */
export interface Alignment {
  readonly key: string;
  readonly match: Fit["match"];
  readonly strength: FitStrength;
  /** The published need or offer it rests on. Absent where only the initiative's own words suggest it. */
  readonly listing?: PublicSupportListing;
  /** What their side is: "They need", or what their words suggest. */
  readonly theirLead: string;
  readonly theirs: string;
  readonly yourLead: "You offer" | "You need";
  readonly yours: string;
}

/** The two sides of every fit, in rank order. A listing withdrawn since the fit was worked out is left out. */
export function alignments(fit: ProjectSuggestion | null, initiative: Pick<PublicInitiative, "needs" | "offers"> | null): Alignment[] {
  if (!fit || !initiative) return [];
  const listed = new Map([...initiative.needs, ...initiative.offers].map((listing) => [listing.uri, listing]));
  return fit.fits.flatMap(({ query, match }): Alignment[] => {
    const evidence = match.evidence;
    const listing = evidence.type === "listing" ? listed.get(evidence.uri) : undefined;
    if (evidence.type === "listing" && !listing) return [];
    const theyNeed = query.kind === "offer";
    const title = String(query.value.title), more = query.value.description;
    return [{
      key: `${query.kind}:${query.entryId}`,
      match,
      strength: fitStrength(match.evidenceKind, match.reciprocal),
      ...(listing ? { listing } : {}),
      theirLead: listing ? (theyNeed ? "They need" : "They offer") : fitLead(match.evidenceKind).lead,
      theirs: listing ? askWords(listing.title, listing.description).text : evidence.passage.trim(),
      yourLead: theyNeed ? "You offer" : "You need",
      yours: askWords(title, typeof more === "string" ? more : null).text,
    }];
  });
}

/** The listings that align come first, each list otherwise in its own order. */
export function alignedFirst<Item extends { uri: string }>(listings: readonly Item[], aligned: ReadonlySet<string>): Item[] {
  return [...listings.filter(({ uri }) => aligned.has(uri)), ...listings.filter(({ uri }) => !aligned.has(uri))];
}
