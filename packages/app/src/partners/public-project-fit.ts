import type { PublicInitiative, PublicSupportListing } from "@weave/api/public-initiative-contract";
import type { ListingPartnerEntry, ProjectEvidence } from "@weave/api/partner-matcher";
import { rankPartners } from "@weave/api/partner-ranking";
import { projectPassages } from "@weave/api/public-projects-contract";
import { privatePartnerQueries, projectSuggestions, type ProjectSuggestion } from "./certified-suggestions.ts";
import type { PublicProjectCard } from "./public-projects.ts";

/** The person's needs and offers as the partner search reads them: the kept items of the card on screen. */
type Entry = Parameters<typeof privatePartnerQueries>[2][number];

/** A project chosen without a draft contributes only its own published listings. */
export function publishedSubject({ project, needs, offers }: PublicInitiative) {
  const entry = (item: PublicSupportListing): Entry => ({
    id: item.uri, value: { title: item.title, description: item.description, capitalForms: item.capitalForms, status: "open" },
  });
  return {
    id: project.uri, revision: 0, needs: needs.map(entry), offers: offers.map(entry),
    card: { name: project.name, description: project.description.join(" "), locations: project.place ? [project.place] : [] },
  };
}

/**
 * How this project could partner with the person's own initiative, worked out on this device from the
 * card's open needs and offers and the project's own words on its card. Nothing about the person leaves
 * the device. Null when the card names no open need or offer to compare, and a suggestion with no fits
 * when the words share nothing.
 *
 * A published listing can give a direct fit. A description alone can only suggest a possible fit.
 * Kept apart from public-project.ts so list pages do not load the partner-ranking engine and its locality tables just to link to project pages.
 */
export function projectFit(
  card: PublicProjectCard,
  initiative: { id: string; revision: number; needs: readonly Entry[]; offers: readonly Entry[]; card?: unknown },
  now = Date.now(),
  detail?: PublicInitiative,
): ProjectSuggestion | null {
  // Ranked as Partners for you ranks, with the card read for what the initiative does (DL-144), so the two never disagree.
  const queries = privatePartnerQueries(initiative.id, initiative.revision, initiative.needs, initiative.offers, initiative.card);
  if (!queries.length) return null;
  const current = detail?.project.uri === card.uri ? detail : undefined;
  const listings: ListingPartnerEntry[] = current ? (["need", "offer"] as const).flatMap(kind =>
    (kind === "need" ? current.needs : current.offers).map(item => ({
      ...item, kind, description: item.description ?? "", projectUri: card.uri, projectName: card.name,
    }))) : [];
  const passages = current?.project.description.length ? current.project.description : projectPassages(card);
  const evidence: ProjectEvidence[] = passages.map((passage, index) => ({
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
    sourceIndexedAt: current?.project.checkedAt ?? card.checkedAt,
    fetchedAt: current?.project.checkedAt ?? card.checkedAt,
    extractionVersion: "public-card",
    kind: "work",
  }));
  const matches = rankPartners({ queries, listings, publicEvidence: evidence, now, limitPerEntryAndKind: 1 });
  return projectSuggestions(matches, queries)[0] ?? { id: card.uri, name: card.name, fits: [], passages: [] };
}
