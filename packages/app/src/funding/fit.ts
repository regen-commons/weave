import type { FundingFit } from "@weave/api/fund-order";
import type { Evaluation } from "./contracts.ts";

/**
 * How well a program's own documented purpose matches an initiative's own words, in four plain
 * levels (DL-129). The levels read Funding's fit, a score from 0 to 100 on the rubric's scale, worked out
 * from the fields of work, people and places both name (DL-143). Fit is about topics and place
 * only: it never says whether anyone may apply.
 */
export { compareFit, FIT_FLOORS, fundingFit, type FitPlace, type FundingFit } from "@weave/api/fund-order";

/** What each level is called, on a fit line and in an export (VOICE.md). Never a number. */
export const FIT_LABELS: Readonly<Record<FundingFit, string>> = {
  strong: "Strong fit",
  good: "Good fit",
  possible: "Possible fit",
  low: "Low fit",
};

/** What a fit line explains on request: the fields and places it rests on, and what it is not. */
export function fitExplanation(result: Pick<Evaluation, "thematicFit">): string {
  const topics = result.thematicFit.evidenceTerms;
  // Since DL-143 these are the fields of work, people and places both sides name, field first.
  const basis = topics.length
    ? `In common: ${topics.slice(0, 5).join(", ")}.`
    : "No field of work or place in common with your card.";
  return `${basis} Worked out on this device from what your card and the program each describe. Fit is not eligibility.`;
}
