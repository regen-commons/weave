import {
  CatalogSchema,
  ConditionsSchema,
  RulesSchema,
  type Bundle,
} from "./contracts.ts";
import { validConditions } from "../../../../dist/matching.mjs";
import {
  accessSign,
  awardLabel,
  catalogEntries,
  findEntry,
  fundingEyebrow,
  opportunityHref,
  researchSnapshotDate,
  type AccessTone,
} from "./entry-fund.ts";
import { fundingBackHref, fundingSearch, legacyFundingHref } from "./query.ts";

export {
  accessSign,
  awardLabel,
  catalogEntries,
  findEntry,
  fundingBackHref,
  fundingEyebrow,
  fundingSearch,
  legacyFundingHref,
  opportunityHref,
  researchSnapshotDate,
  type AccessTone,
};

export function parseBundle(catalog: unknown, rules: unknown, conditions: unknown): Bundle {
  const parsed = CatalogSchema.parse(catalog);
  if (new Set(parsed.funds.map((fund) => fund.id)).size !== parsed.funds.length)
    throw new Error("Duplicate fund identities.");
  for (const fund of parsed.funds)
    if (
      new Set(fund.enrichment.programs.map((program) => program.id)).size !== fund.enrichment.programs.length
    )
      throw new Error("Duplicate program identities.");
  const screened = ConditionsSchema.safeParse(conditions);
  return {
    catalog: parsed,
    rules: RulesSchema.parse(rules).rules,
    conditions:
      screened.success && validConditions(screened.data, parsed.funds) ? screened.data.conditions : null,
  };
}
