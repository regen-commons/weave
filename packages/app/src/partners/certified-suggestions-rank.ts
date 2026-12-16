import type { PublicEvidenceSnapshot } from "@weave/api/matching-contract";
import type { PartnerEntry } from "@weave/api/partner-matcher";
import { rankPartners, type RankedPartnerMatch } from "@weave/api/partner-ranking";

/**
 * Ranks the draft's entries against the snapshot on this device: other projects' published listings as direct
 * fits (DL-155, step 5), then public project evidence. Kept in its own module so the partner-ranking engine
 * and its locality tables load in the suggestions worker (or as a dynamic fallback), never in the main app bundle.
 */
export function rankCertifiedSuggestions(
  workspaceId: string,
  queries: readonly PartnerEntry[],
  evidence: PublicEvidenceSnapshot["evidence"],
  listings: PublicEvidenceSnapshot["listings"] = [],
): RankedPartnerMatch[] {
  return rankPartners({
    queries: queries.filter(({ initiativeId }) => initiativeId === workspaceId),
    publicEvidence: evidence,
    listings,
    limitPerEntryAndKind: 3,
  });
}
