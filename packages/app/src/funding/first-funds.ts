import type { Bundle, Entry, Fund } from "./contracts.ts";
import { closingDay, closingDayEnds, timeToClose } from "./deadline.ts";
import { catalogEntries } from "./entry-fund.ts";
import { filterFunding, emptyFundingFilters, type FundingFilters } from "./select.ts";

/**
 * The first funds Funding shows, built into the app so they appear with the page instead of
 * after the 3.6 MB catalog (quality's Lighthouse work: the first card was the largest paint).
 * They are the list's own first cards with no initiative compared and no filter: the soonest
 * closing. The full catalog replaces them with the same cards in the same places.
 */

/** How many cards the page shows before the catalog arrives: whole rows at one to four columns. */
export const FIRST_FUNDS_SHOWN = 12;
/** How many the build keeps, so the page still has its first cards on a later day as calls close. */
export const FIRST_FUNDS_KEPT = 18;

const DAY_MS = 86_400_000;
const HOME_UPCOMING = 4;
const HOME_CLOSING_SOON_DAYS = 30;

/**
 * One first card as the build keeps it: its entry's fund with only what a card reads, the fund's
 * own fields and this one program, without the fund's other programs or its source history. The
 * program is kept once, inside the fund, and becomes the entry's program again when read.
 */
export interface FirstFund {
  readonly id: string;
  readonly fund: Fund;
}
export interface FirstFunds {
  /** When the build chose them. */
  readonly asOf: string;
  /** The list's first cards then, in its order. */
  readonly funds: readonly FirstFund[];
  /**
   * End-of-closing-day timestamps (UTC ms) for every call open at `asOf` with a closing date,
   * sorted ascending, so Home can count calls closing within 30 days without downloading the
   * 3.6 MB catalog.
   */
  readonly closings?: readonly number[];
}

export function firstFund(entry: Entry): FirstFund {
  const { fund, program } = entry;
  return { id: entry.id, fund: { ...fund, enrichment: { ...fund.enrichment, programs: program ? [program] : [], sources: [] } } };
}
export const firstEntry = ({ id, fund }: FirstFund): Entry => ({ id, fund, program: fund.enrichment.programs[0] ?? null });

/** The file the build writes: the first funds in the list's own order as of `asOf`. */
export function firstFundsFile(bundle: Bundle, asOf: Date, kept = FIRST_FUNDS_KEPT): FirstFunds {
  const entries = catalogEntries(bundle);
  const listed = filterFunding(entries, { ...emptyFundingFilters, sort: "closing" }, null, asOf);
  const closings = entries
    .flatMap((entry) => {
      const application = entry.program?.application;
      if (!application?.closesOn || !(timeToClose(entry, asOf) >= 0)) return [];
      return [closingDayEnds(closingDay(application.closesOn, application.deadlineInstant))];
    })
    .sort((a, b) => a - b);
  return { asOf: asOf.toISOString(), funds: listed.slice(0, kept).map(firstFund), closings };
}

/**
 * The cards to show now, before the catalog arrives: those still open, soonest closing first. Calls
 * that closed since the build drop out, and the full list then starts with the ones left, so the
 * catalog only adds cards after them. With none left the page waits for the catalog as before.
 */
export function firstPage(file: FirstFunds, now: Date, shown = FIRST_FUNDS_SHOWN): Entry[] {
  const open = file.funds.map(firstEntry).filter((entry) => timeToClose(entry, now) >= 0);
  return filterFunding(open, { ...emptyFundingFilters, sort: "closing" }, null, now).slice(0, shown);
}

/**
 * Home's closing-soon strip derived directly from the build-time snapshot when still fresh.
 * Returns undefined if the snapshot is before `now` or too many of its kept calls have closed,
 * in which case Home falls back to the catalog worker.
 */
export function closingSoonFromFirstFunds(
  file: FirstFunds,
  now: Date,
): { readonly upcoming: Entry[]; readonly closingSoon: number } | undefined {
  if (!file.closings) return undefined;
  const builtAt = Date.parse(file.asOf);
  const at = now.getTime();
  if (!Number.isFinite(builtAt) || at < builtAt) return undefined;
  const open = file.funds.map(firstEntry).flatMap((entry) => {
    const left = timeToClose(entry, now);
    return left >= 0 ? [{ entry, left }] : [];
  });
  const stillOpen = file.closings.filter((end) => end >= at);
  if (open.length < HOME_UPCOMING && (open.length < stillOpen.length || (open.length === 0 && file.funds.length > 0)))
    return undefined;
  const upcoming = [...open]
    .sort(
      (a, b) =>
        a.left - b.left ||
        a.entry.fund.displayName.localeCompare(b.entry.fund.displayName) ||
        (a.entry.program?.name ?? "").localeCompare(b.entry.program?.name ?? ""),
    )
    .slice(0, HOME_UPCOMING)
    .map(({ entry }) => entry);
  const limit = HOME_CLOSING_SOON_DAYS * DAY_MS;
  const closingSoon = stillOpen.filter((end) => end - at <= limit).length;
  return { upcoming, closingSoon };
}

/** Whether the list is in its own first view: no search, no filter and its own order. */
export function isFirstView(filters: FundingFilters): boolean {
  return (
    !filters.search.trim() &&
    !filters.access.length &&
    !filters.region.length &&
    !filters.theme.length &&
    !filters.kind.length &&
    !filters.closing &&
    !filters.group &&
    (!filters.sort || filters.sort === "closing")
  );
}
