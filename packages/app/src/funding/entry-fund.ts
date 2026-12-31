import type { FundingLead } from "@weave/api/record-first-view";
import { fullDate } from "../dates.ts";
import { ACCESS } from "../../../../dist/domain.mjs";
import type { IconName } from "../ui/icons.ts";
import type { Bundle, Catalog, Entry, Fund, Program } from "./contracts.ts";
import { fundingSearch } from "./query.ts";

/** Priority groups the matcher assigns (kept in lockstep with `dist/matching.mjs` by test). */
export const MATCH_GROUPS: Readonly<Record<string, string>> = {
  lead: "Research leads",
  check: "Check scope, funding type or access",
  unverified: "Unverified funding offers",
  limited: "Limited relevance",
  outside: "Conflicts or funding preferences",
};

/**
 * One program merged onto its funder, matching `programFund` in `dist/matching.mjs` without
 * pulling the lexical matcher or re-parsing validated catalog data through Zod on every card.
 */
export function entryFund(fund: Fund, program: Program | null): Fund {
  if (!program) return fund;
  const { award, application } = program;
  const amount = (n: number) => `${award.currency} ${new Intl.NumberFormat("en-US").format(n)}`;
  const awardText =
    award.note ||
    (award.min != null && award.max != null
      ? `${amount(award.min)}–${amount(award.max)}`
      : award.max != null
        ? `Up to ${amount(award.max)}`
        : award.min != null
          ? `From ${amount(award.min)}`
          : "Current award range not verified");
  return {
    ...fund,
    displayProgramId: program.id,
    program: program.name,
    access: application.route,
    accessDetail: application.note,
    amount: `${award.basis === "historical" ? "Historical terms: " : ""}${awardText}`,
    timing: application.note,
    openingDate: application.opensOn,
    deadlineDate: application.closesOn,
    deadlineInstant: application.deadlineInstant,
    deadlineCandidates: application.deadlineCandidates,
    evidenceUrl: application.url || program.evidence[0]?.url || fund.evidenceUrl,
  };
}

export function catalogEntries(bundle: Bundle): Entry[] {
  return bundle.catalog.funds.flatMap<Entry>((fund) =>
    fund.enrichment.programs.length
      ? fund.enrichment.programs.map((program) => ({ id: `${fund.id}::${program.id}`, fund, program }))
      : [{ id: fund.id, fund, program: null }],
  );
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const isDay = (value: unknown): value is string =>
  typeof value === "string" &&
  ISO_DAY.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
// No place's calendar runs more than 14 hours ahead of UTC.
const LATEST_LOCAL_OFFSET_MS = 14 * 60 * 60 * 1000;

/**
 * The latest day this catalog records checking an official source: whole-record research,
 * a source version or dated program evidence. Partial reviews and journaled revisions date
 * their sources and evidence but do not move a record's whole-record research date, so
 * `researchCheckedOn` alone falls behind them. A day after compilation cannot be in this
 * catalog and is ignored. Null when no usable day is recorded; say so rather than guess.
 */
export function researchSnapshotDate(catalog: Catalog): string | null {
  const compiled = Date.parse(catalog.compiledAt);
  const limit = Number.isNaN(compiled)
    ? null
    : new Date(compiled + LATEST_LOCAL_OFFSET_MS).toISOString().slice(0, 10);
  let latest: string | null = null;
  const consider = (value: unknown) => {
    if (isDay(value) && (!limit || value <= limit) && (!latest || value > latest)) latest = value;
  };
  consider(catalog.researchCheckedOn);
  for (const fund of catalog.funds) {
    consider(fund.verifiedOn);
    for (const source of fund.enrichment.sources) consider(source.checkedOn);
    for (const program of fund.enrichment.programs)
      for (const evidence of program.evidence) consider(evidence.checkedOn);
  }
  return latest;
}

export type AccessTone = "success" | "warning" | "info";
const ACCESS_TONES: Record<string, AccessTone | undefined> = { green: "success", amber: "warning", purple: "info" };
const ACCESS_ICONS: Record<string, IconName | undefined> = {
  open: "check",
  rolling: "check",
  restricted: "people",
  relationship: "people",
  directory: "globe",
  future: "clock",
  closed: "lock",
  conflicting: "alert",
};

/** How a card shows a way in: the catalog's own label, with an icon and a tone that repeat it. */
export function accessSign(access: string): { label: string; icon: IconName; tone?: AccessTone } {
  const known = ACCESS[access];
  return {
    label: known?.label ?? "Application route needs checking",
    icon: ACCESS_ICONS[access] ?? "info",
    tone: known ? ACCESS_TONES[known.tone] : undefined,
  };
}

/** Use structured current terms in the comparison row. The full note stays in the opportunity. */
export function awardLabel(award: Program["award"] | undefined): string {
  if (award?.basis === "historical") return "Past award terms";
  if (award?.basis !== "current_offer" || !award.currency) return "See award details";
  const { min, max, currency } = award;
  const amount = (value: number) => new Intl.NumberFormat("en").format(value);
  if (min !== null && max !== null)
    return min === max ? `${currency} ${amount(min)}` : `${currency} ${amount(min)} to ${amount(max)}`;
  if (max !== null) return `Up to ${currency} ${amount(max)}`;
  if (min !== null) return `From ${currency} ${amount(min)}`;
  return "See award details";
}

/** Only a verified, current per-award figure gets the large type. Keep qualifications in full. */
export function awardOverview(fund: Pick<Fund, "amount">, program: Program | null) {
  const award = program?.award;
  const label = awardLabel(award);
  const note = fund.amount.trim();
  if (!award) return {
    label: "Award", value: note && note.length <= 40 ? note : "Amount unverified",
    note: note.length > 40 ? note : "",
  };
  if (award.basis === "historical") return { label: "Award", value: "Past terms only", note };
  if (award.basis !== "current_offer" || !award.currency || (award.min === null && award.max === null)) return {
    label: "Award", value: award.basis === "current_offer" ? "See award terms" : "Not stated", note,
  };
  const maximum = award.min === null && award.max !== null;
  return {
    label: maximum ? "Maximum award" : "Award",
    value: maximum ? label.replace(/^Up to /u, "") : label,
    note: award.note && note !== label ? note : "",
  };
}

/** Public, time-independent facts for a link's first paint and the same record in the app.
 * The current access sign, screening answers and matches never come from the built preview. */
export function fundingOverview(fund: Fund, program: Program | null, conditions: Bundle["conditions"]): {
  lead: FundingLead; awardNote: string;
} {
  const award = awardOverview(fund, program);
  const partner = conditions?.find(c => c.fundId === fund.id && c.programId === program?.id &&
    c.category === "partner" && c.kind === "prerequisite");
  const types = program?.applicants.types.join(", ");
  const first = program?.applicants.requirements[0];
  const applicants = types ? types.charAt(0).toUpperCase() + types.slice(1) : first || "Applicant types unverified";
  const requirement = partner?.requirement ?? first;
  return {
    lead: {
      label: award.label,
      value: award.value,
      deadline: fund.deadlineDate ? `Deadline ${fullDate(fund.deadlineDate)}` : fund.deadlineCandidates ? "Sources disagree on the deadline" : fund.access === "rolling" ? "" : "Deadline unverified",
      place: program?.geography.scope || fund.regions.join(", ") || "Scope unverified",
      applicants,
      requirement: requirement && requirement !== applicants ? requirement : "",
    },
    awardNote: award.note,
  };
}

const FUNDING_KINDS: Record<string, string | undefined> = {
  grant: "Grant",
  investment: "Investment",
  fellowship: "Fellowship",
  prize: "Prize",
  scholarship: "Scholarship",
  mixed: "Mixed funding",
};

/**
 * The line above a funding card's title: the kind of funding and, where the source states a
 * current one, the award. Most programs state none, so the kind stands alone.
 */
export function fundingEyebrow(program: Pick<Program, "instrument" | "award"> | null | undefined): string {
  const kind = FUNDING_KINDS[program?.instrument ?? ""] ?? "Funding";
  const award = awardLabel(program?.award);
  if (program?.award.basis !== "current_offer" || award === "See award details") return kind;
  return `${kind}, ${/^(Up to|From) /.test(award) ? award.charAt(0).toLowerCase() + award.slice(1) : award}`;
}

export function opportunityHref(entry: Entry, search = ""): string {
  const query = new URLSearchParams();
  if (entry.program) query.set("program", entry.program.id);
  // A filter can hold several values, so each is added, never set over the last.
  for (const [key, value] of fundingSearch(search)) query.append(key, value);
  return `/funding/${entry.fund.id}${query.size ? `?${query}` : ""}`;
}

/** A stale or mistyped program must never silently open a different call. */
export function findEntry(entries: Entry[], fundId: string, programId: string | null): Entry | undefined {
  return (
    entries.find(
      (entry) =>
        entry.fund.id === fundId && (programId === null ? !entry.program : entry.program?.id === programId),
    ) ?? (programId === null ? entries.find((entry) => entry.fund.id === fundId) : undefined)
  );
}
