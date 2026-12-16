import type { ProjectEvidence } from "@weave/api/partner-matcher";
import { rankPartners } from "@weave/api/partner-ranking";
import { projectPassages } from "@weave/api/public-projects-contract";
import { privatePartnerQueries, projectSuggestions, type ProjectSuggestion } from "./certified-suggestions.ts";
import type { PublicProjectCard } from "./public-projects.ts";

/** The person's needs and offers as the partner search reads them: the kept items of the card on screen. */
type Entry = Parameters<typeof privatePartnerQueries>[2][number];

/**
 * How this project could partner with the person's own initiative, worked out on this device from the
 * card's open needs and offers and the project's own words on its card. Nothing about the person leaves
 * the device. Null when the card names no open need or offer to compare, and a suggestion with no fits
 * when the words share nothing.
 *
 * The project's words are read as its work, never as an offer or a request it made, so every fit here is
 * a possible fit, as in Partners for you (DL-052). Kept apart from public-project.ts so Home and list
 * pages do not load the partner-ranking engine and its locality tables just to link to project pages.
 */
export function projectFit(
  card: PublicProjectCard,
  initiative: { id: string; revision: number; needs: readonly Entry[]; offers: readonly Entry[]; card?: unknown },
  now = Date.now(),
): ProjectSuggestion | null {
  // Ranked as Partners for you ranks, with the card read for what the initiative does (DL-144), so the two never disagree.
  const queries = privatePartnerQueries(initiative.id, initiative.revision, initiative.needs, initiative.offers, initiative.card);
  if (!queries.length) return null;
  const evidence: ProjectEvidence[] = projectPassages(card).map((passage, index) => ({
    id: `${card.uri}#card-${index}`,
    projectUri: card.uri,
    projectName: card.name,
    sourceUri: card.uri,
    sourceUrl: card.sourceUrl,
    cid: "",
    contentHash: "",
    fieldPath: `passages/${index}`,
    passage,
    sourceCreatedAt: card.sharedAt,
    sourceIndexedAt: card.checkedAt,
    fetchedAt: card.checkedAt,
    extractionVersion: "public-card",
    kind: "work",
  }));
  const matches = rankPartners({ queries, publicEvidence: evidence, now, limitPerEntryAndKind: 1 });
  return projectSuggestions(matches, queries)[0] ?? { id: card.uri, name: card.name, fits: [], passages: [] };
}
