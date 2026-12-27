/**
 * The order Funding and the MCP tool list fund programs in for an initiative (DL-129, DL-163). Both
 * sort with it, so they never disagree. It holds no word lists, so a page can load it.
 */

/** Four plain levels of fit, read from Funding's score from 0 to 100 (DL-129). */
export type FundingFit = "strong" | "good" | "possible" | "low";

/**
 * The lowest score of each level (DL-129). Since DL-143 one field of work in common scores 40, a
 * Good fit; a field and the program's own country, or two fields, 60 and more, a Strong one; a field
 * named only as an example, people or tools alone stay Possible or Low.
 */
export const FIT_FLOORS: Readonly<Record<FundingFit, number>> = { strong: 60, good: 40, possible: 20, low: 0 };

/** The level a thematic score reads as. Null where the rubric could not assess the program. */
export function fundingFit(score: number | null): FundingFit | null {
  if (score === null || !Number.isFinite(score)) return null;
  if (score >= FIT_FLOORS.strong) return "strong";
  if (score >= FIT_FLOORS.good) return "good";
  if (score >= FIT_FLOORS.possible) return "possible";
  return "low";
}

/** What a program's place in the list rests on. */
export interface FitPlace {
  readonly score: number | null;
  /** Whether its call has closed, as `effectiveAccess` reads it. A call that has not opened yet has not closed. */
  readonly closed: boolean;
  /** Where research priority puts it. Programs with equal fit keep this order. */
  readonly priority: number;
}

const LEVELS: readonly (FundingFit | null)[] = ["strong", "good", "possible", "low", null];

/**
 * Strongest level of fit first. Within one level a closed call comes after every call that is not
 * known to be closed, then the higher score comes first, and equal scores keep research priority's
 * order. A closed call never falls below a weaker level: it may open again, and fit is about the
 * work. A program whose fit could not be assessed comes after every assessed one, and one with no
 * result at all comes last.
 */
export function compareFit(a: FitPlace | undefined, b: FitPlace | undefined): number {
  if (!a || !b) return Number(!a) - Number(!b);
  return (
    LEVELS.indexOf(fundingFit(a.score)) - LEVELS.indexOf(fundingFit(b.score)) ||
    Number(a.closed) - Number(b.closed) ||
    (b.score ?? 0) - (a.score ?? 0) ||
    a.priority - b.priority
  );
}
