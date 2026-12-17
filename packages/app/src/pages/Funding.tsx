import { beginSearchUsage } from "../usage.ts";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { uuid } from "@weave/api/account-contract";
import { useDraft } from "../describe/use-draft.ts";
import type { FixtureContext } from "../fixtures.ts";
import { fundingFixture, teamFixture } from "../fixtures.ts";
import { catalogEntries, researchSnapshotDate } from "../funding/entry-fund.ts";
import { lastChoiceWins } from "../funding/change.ts";
import { applyFundingFacet, fundingFacets, fundingSorts, fundingVocabulary } from "../funding/facets.ts";
import {
  emptyFundingFilters,
  filterFunding,
  FUNDING_WORKSPACE,
  fundingListSearch,
  fundingOrder,
  readBrowsing,
  readFundingFilters,
  readFundingWorkspace,
  writeBrowsing,
  type FundingFilters as Filters,
} from "../funding/select.ts";
import { fundingSubject, NO_INITIATIVE, subjectLine, subjectOptions, workspaceChoiceId } from "../funding/subject.ts";
import { useWorkspaceFunding } from "../funding/workspace.ts";
import { detailsLine } from "../funding/details.ts";
import { FIRST_FUNDS } from "../funding/first-funds-data.ts";
import { firstPage, isFirstView } from "../funding/first-funds.ts";
import type { Entry } from "../funding/contracts.ts";
import { useCatalog } from "../funding/use-catalog.ts";
import { useListedDrafts, useOpenDraft } from "../initiative/use-drafts.ts";
import { useSocial } from "../social/context.tsx";
import { CardGrid } from "../ui/Card.tsx";
import { CardGridSkeleton } from "../ui/CardSkeleton.tsx";
import { ListEnd, ListEndHold, useAddedFocus } from "../ui/ListEnd.tsx";
import { Heading } from "../ui/Heading.tsx";
import { ListLayout } from "../ui/layouts.tsx";
import { OpportunityCard } from "../ui/OpportunityCard.tsx";
import { FilterBar } from "../ui/FilterBar.tsx";
import { EmptyState } from "../ui/EmptyState.tsx";
import { RadioMenu } from "../ui/RadioMenu.tsx";
import { StatusLine } from "../ui/StatusLine.tsx";
import { fullDate } from "../dates.ts";
import { replaceRouteQuietly, routePath, routeSearch } from "../router.tsx";
import { DescribePrompt } from "../ui/DescribePrompt.tsx";
import { ButtonLink } from "../ui/ButtonLink.tsx";

const LazyFundingProfile = lazy(() =>
  import("../ui/FundingProfile.tsx").then((module) => ({ default: module.FundingProfile })),
);
const LazySuggestFund = import.meta.env.DEV
  ? lazy(() => import("../funding/SuggestFund.tsx").then((module) => ({ default: module.SuggestFund })))
  : () => null;
import { FUNDING_COMMONS } from "../links.ts";
import { firstAddOfVisit } from "../shortlist/use-shortlist.ts";
import { SHORTLIST_FULL, type ShortlistChange } from "../shortlist/ShortlistButton.tsx";
import { ShortlistCount } from "../shortlist/ShortlistCount.tsx";
import { ExportMenu } from "../export/ExportMenu.tsx";
import { fundingCsv, fundingDocument, fundingExport, fundingFileName } from "../funding/export.ts";
import { teamWorkspacePath } from "../routes.ts";
/** How many cards the list holds at first, and how many each further batch adds. */
const BATCH = 24;
/** What the list counts: each program, and each funder whose programs are not researched yet. */
const THINGS = "funds";

function selectFunding(workspaceId: string | null, browsing: boolean): void {
  const params = new URLSearchParams(routeSearch());
  if (workspaceId) params.set(FUNDING_WORKSPACE, workspaceId);
  else params.delete(FUNDING_WORKSPACE);
  writeBrowsing(browsing, params);
  replaceRouteQuietly(`/funding${params.size ? `?${params}` : ""}`, true);
}

export function Funding({ fixture, search }: { fixture?: FixtureContext; search: string }) {
  const example = useMemo(
    () => (import.meta.env.DEV && fixture ? fundingFixture(fixture) : undefined),
    [fixture?.state, fixture?.scenario],
  );
  // Someone with an initiative can still browse without one, and then nothing is ranked (DL-129).
  const browsing = readBrowsing(search);
  const workspaceId = browsing ? null : readFundingWorkspace(search);
  const workspace = useWorkspaceFunding(workspaceId);
  const workspaceCard = workspace.state === "ready" ? workspace.card : undefined;
  const catalog = useCatalog(example, workspaceCard, {
    compare: !browsing && (workspaceId === null || !!workspaceCard),
  });
  const { draft } = useDraft();
  const social = useSocial();
  const workspaces = (social?.state.workspaces ?? []).flatMap((record) =>
    record.group && uuid(record.workspaceId)
      ? [{ id: workspaceChoiceId(record.workspaceId), name: record.name, workspaceId: record.workspaceId }]
      : [],
  );
  const subject = fundingSubject(draft, useListedDrafts(), workspaces,
    workspaceId === null ? undefined : { id: workspaceId, card: workspaceCard });
  const comparing = workspace.state === "loading"
    ? { before: "Opening the workspace to compare funding.", name: "", after: "" }
    : workspace.state === "unavailable"
      ? { before: workspace.message, name: "", after: "" }
      : subjectLine(subject, browsing) ?? (workspaceCard
        ? { before: "", name: workspaceCard.confirmed?.name ?? "", after: " has no description to compare with funding yet." }
        : null);
  const subjectChoices = subjectOptions(subject, workspaceId !== null || browsing);
  // The initiative's details for funding sit beside its name and open in a dialog (DL-131).
  const details = !browsing && subject.current?.checked ? (workspaceCard ?? draft).funding.form : null;
  const canEditDetails = workspaceId === null && !!details;
  const [editing, setEditing] = useState(false);
  const openInTab = useOpenDraft();
  // The initiative last picked in Change Initiative, while it opens. The menu marks it at once, as the
  // Kind of group filter on Initiatives marks its choice before the list arrives.
  const [chosen, setChosen] = useState<string | null>(null);
  const pendingDraft = useRef<string | null>(null);
  const [changeProblem, setChangeProblem] = useState("");
  const latest = useRef({ openInTab, social });
  useEffect(() => {
    latest.current = { openInTab, social };
  });
  // Each arrow press in the menu is a choice. One opening runs at a time and the last choice wins, so
  // the page ends on the initiative reached. A refusal leaves the page on the one it was on.
  const [compareWith] = useState(() =>
    lastChoiceWins(
      (id) => latest.current.openInTab(id),
      ({ id, problem }) => {
        if (pendingDraft.current !== id || routePath() !== "/funding") return;
        if (problem) setChangeProblem(problem instanceof Error ? problem.message : "That initiative did not open. Try again.");
        else {
          selectFunding(null, false);
          latest.current.social?.refresh();
        }
        pendingDraft.current = null;
        setChosen(null);
      },
    ),
  );
  function choose(id: string) {
    setChangeProblem("");
    setEditing(false);
    const selectedWorkspace = workspaces.find((option) => option.id === id);
    if (id === NO_INITIATIVE || selectedWorkspace || (id === draft.id && pendingDraft.current === null)) {
      pendingDraft.current = null;
      setChosen(null);
      selectFunding(selectedWorkspace?.workspaceId ?? null, id === NO_INITIATIVE);
      return;
    }
    if (id === subject.current?.id && pendingDraft.current === null) return;
    pendingDraft.current = id;
    setChosen(id);
    compareWith(id);
  }
  const [filters, setFilters] = useState<Filters>(() => readFundingFilters(search));
  // What the list's own actions could not do, the shortlist's and Export's, said once above the cards.
  const [listProblem, setListProblem] = useState("");
  // Whether this page has said where the first bookmark of the visit went (DL-153).
  const [told, setTold] = useState(false);
  const [limit, setLimit] = useState(BATCH),
    [retried, setRetried] = useState(false);
  const state = fixture?.state;
  const loading = catalog.loading || (state === "loading" && !retried),
    failed =
      catalog.error ||
      (state === "error" && !retried ? "The catalog did not load. Your choices are still here." : "");
  const entries = useMemo(() => (catalog.bundle ? catalogEntries(catalog.bundle) : []), [catalog.bundle]);
  const researchDate = useMemo(
    () => (catalog.bundle ? researchSnapshotDate(catalog.bundle.catalog) : null),
    [catalog.bundle],
  );
  const vocabulary = useMemo(() => fundingVocabulary(entries), [entries]);
  // Ranking needs a card to compare with; without one its group and its sort order mean nothing.
  const personalized = !!catalog.results;
  const visibleFilters = {
    ...filters,
    group: personalized ? filters.group : "",
    sort: fundingOrder(filters.sort, personalized),
  };
  const selected = useMemo(
    () => filterFunding(entries, visibleFilters, catalog.results),
    [entries, filters, catalog.results],
  );
  const results = new Map(catalog.results?.map((result) => [result.documentId, result]));
  useEffect(() => setLimit(BATCH), [filters]);
  const added = useAddedFocus(Math.min(limit, selected.length));
  // With an initiative compared, the list's own order is its fit, which the ranking gives.
  // For a team workspace address, fit is expected while the workspace loads and never read from the device draft.
  const expectsFit = !browsing && (
    workspaceId !== null
      ? workspace.state === "loading" || (workspace.state === "ready" && catalog.personalized)
      : catalog.subjectKnown && catalog.personalized
  );
  const awaitingFit = workspace.state === "loading" ||
    (expectsFit && !catalog.results && !catalog.error && fundingOrder(filters.sort, true) === "fit");
  // The fit's own filter and order are in the bar from the moment fit is expected, not from when the
  // ranking lands, so the bar's row does not grow under a person already reading it. The Fit filter
  // waits in its settled look until ranking finishes, and goes only if ranking fails.
  const fitShown = personalized || (expectsFit && !catalog.error);
  const facets = fundingFacets(vocabulary, visibleFilters, fitShown).map(
    (facet) => (facet.key === "group" && !personalized ? { ...facet, waiting: true } : facet),
  );
  const searchText = visibleFilters.search.trim();
  type MeasuredSearch = { text: string; report: ReturnType<typeof beginSearchUsage> };
  const [measuredSearch, setMeasuredSearch] = useState<MeasuredSearch | null>(null);
  const reportedSearch = useRef<MeasuredSearch | null>(null);
  useEffect(() => {
    if (fixture || !searchText) {
      setMeasuredSearch(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setMeasuredSearch({ text: searchText, report: beginSearchUsage("funding") });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [searchText, fixture]);
  useEffect(() => {
    if (!measuredSearch || measuredSearch.text !== searchText || loading && !failed ||
        reportedSearch.current === measuredSearch) return;
    reportedSearch.current = measuredSearch;
    measuredSearch.report(failed || !entries.length ? "unavailable" : selected.length ? "results" : "empty");
  }, [measuredSearch, searchText, loading, failed, entries.length, selected.length]);
  // Funding's first cards are in its first draw, the same one the build's prerender draws (DL-140):
  // while the catalog loads, in the list's own first view. With an initiative compared they stay
  // until its ranking is ready, and the list then moves once, into its fit order.
  const first = useMemo(() => (example ? [] : firstPage(FIRST_FUNDS, new Date())), [example]);
  const early = (loading || awaitingFit) && !failed && isFirstView(visibleFilters) && first.length ? first : null;
  function shortlistChanged(change: ShortlistChange) {
    setListProblem(change === "full" ? SHORTLIST_FULL : "");
    if (change === "added" && firstAddOfVisit()) setTold(true);
  }
  const exportData = () =>
    fundingExport(selected, results, {
      shortlist: false,
      initiative: catalog.results ? comparing?.name || "your initiative" : null,
      catalogCheckedOn: researchDate,
    });
  const card = (entry: Entry, index: number) => (
    <li key={entry.id} {...added.item(index)}>
      <OpportunityCard
        entry={entry}
        search={listSearch}
        result={results.get(entry.id)}
        onShortlist={shortlistChanged}
        teamLine={
          import.meta.env.DEV && example
            ? `${teamFixture(null).length} partner asks, ${teamFixture(null).filter((ask) => ask.candidates.length).length} that people on the list could fill`
            : undefined
        }
      />
    </li>
  );
  // The address for the choices in force, worked out as the page draws. The cards' links are built
  // from it in the same drawing, so a chip just removed is never still in a card's link.
  const listSearch = fundingListSearch(search, filters, browsing);
  useEffect(() => {
    if (routePath() === "/funding")
      replaceRouteQuietly(`/funding${listSearch ? `?${listSearch}` : ""}`);
  }, [listSearch]);
  // How many funds, and when their sources were checked: as short as the Initiatives page's line.
  const summary = selected.length === entries.length ? `${entries.length} funds.` : `${selected.length} of ${entries.length} funds.`;
  const note = !catalog.bundle
    ? undefined
    : catalog.ranking
      ? "Comparing on this device."
      : researchDate
        ? `Checked on ${fullDate(researchDate)}.`
        : "Source check date unknown.";
  const prompt = (
    <DescribePrompt>Until then, the list is not sorted by fit.</DescribePrompt>
  );
  // The room the line above takes for a checked card, unseen: its words, about as long, and its two
  // actions. Nothing in it is this person's, and nothing in it can be pressed.
  const checkedRoom = (
    <div className="rc-skeleton" data-shape="room" aria-hidden="true">
      <StatusLine
        actions={
          <>
            <button className="rc-button" data-variant="secondary" data-size="sm" type="button" tabIndex={-1}>
              Change Initiative
            </button>
            <button className="rc-button" data-variant="secondary" data-size="sm" type="button" tabIndex={-1}>
              Edit Details
            </button>
          </>
        }
      >
        Showing what fits <strong>Your initiative</strong>.
        <br />
        <span className="rc-meta">No details for funding yet.</span>
      </StatusLine>
    </div>
  );
  return (
    <ListLayout>
      <Heading level={1} size="page">
        Funding
      </Heading>
      {(state === "offline" || !navigator.onLine) && (
        <p className="rc-notice" data-tone="info">
          You are offline. Showing the catalog bundled with this app; the funder's page needs a connection.
        </p>
      )}
      {catalog.bundle?.conditions === null && (
        <p className="rc-notice" data-tone="warning">
          Eligibility screening data is unavailable. Research priority is provisional; check every requirement
          manually.
        </p>
      )}
      {failed && (
        <section className="rc-notice" data-tone="warning" role="alert">
          <div className="rc-notice-body">
            <p>{failed}</p>
            <button
              className="rc-button"
              data-variant="secondary"
              type="button"
              onClick={() => {
                setRetried(true);
                catalog.retry();
              }}
            >
              Try Again
            </button>
          </div>
        </section>
      )}
      {!loading && !entries.length ? (
        <EmptyState
          title="No funding records available"
          action={
            <ButtonLink variant="secondary" href={FUNDING_COMMONS}>
              Browse Current Funding
            </ButtonLink>
          }
        >
          Your initiative is still on this device. Try again or browse the current directory.
        </EmptyState>
      ) : (
        <>
          {/* The bar is here from the first paint, so the list arrives under it and nothing jumps. */}
          <FilterBar
            noun="funding"
            things={THINGS}
            search={visibleFilters.search}
            onSearch={(search) => setFilters((current) => ({ ...current, search }))}
            facets={facets}
            onFacet={(key, chosen) => setFilters((current) => applyFundingFacet(current, key, chosen))}
            sort={{ value: fundingOrder(filters.sort, fitShown), options: fundingSorts(fitShown), defaultValue: fundingOrder("", fitShown) }}
            onSort={(sort) => setFilters((current) => ({ ...current, sort }))}
            count={selected.length}
            total={entries.length}
            summary={summary}
            note={note}
            after={<ShortlistCount kind="funds" told={told} />}
            loading={loading}
            reserve="Checked on 00 November 0000."
            onClear={() => setFilters(emptyFundingFilters)}
            actions={
              <ExportMenu
                count={selected.length}
                what={selected.length === entries.length ? `all ${entries.length} funds` : `the ${selected.length} ${selected.length === 1 ? "fund" : "funds"} shown`}
                waiting={loading || awaitingFit}
                onProblem={setListProblem}
                csv={async () => {
                  const data = exportData();
                  return { name: fundingFileName(data, "csv"), text: fundingCsv(data) };
                }}
                pdf={async () => {
                  const data = exportData();
                  return { name: fundingFileName(data, "pdf"), document: fundingDocument(data) };
                }}
              />
            }
          />
          {/* Which initiative the fit is for, said right above the cards it orders, with its details for
              funding under its name. The menu changes to another initiative at once, and the details
              follow, or to No initiative, for browsing without fit (DL-129, DL-131). */}
          {comparing && (
            <StatusLine
              actions={
                <>
                  {subjectChoices.length > 0 && (
                    <RadioMenu
                      label={subject.current && !browsing ? "Change Initiative" : "Choose Initiative"}
                      legend="Show what fits"
                      size="sm"
                      align="end"
                      options={subjectChoices}
                      value={chosen ?? (browsing ? NO_INITIATIVE : workspaceId !== null
                        ? workspaceChoiceId(workspaceId) : subject.current?.id)}
                      onChange={choose}
                    />
                  )}
                  {workspace.state === "unavailable" && uuid(workspaceId) && (
                    <ButtonLink href={teamWorkspacePath(workspaceId)} variant="secondary" size="sm">
                      Open Team Workspace
                    </ButtonLink>
                  )}
                  {canEditDetails && (
                    <button
                      className="rc-button"
                      data-variant="secondary"
                      data-size="sm"
                      type="button"
                      onClick={() => setEditing(true)}
                    >
                      Edit Details
                    </button>
                  )}
                </>
              }
            >
              {comparing.before}
              {comparing.name && <strong>{comparing.name}</strong>}
              {comparing.after}
              {details && (
                <>
                  <br />
                  <span className="rc-meta">{detailsLine(details) ?? "No details for funding yet."}</span>
                </>
              )}
            </StatusLine>
          )}
          {canEditDetails && editing && (
            <Suspense fallback={null}>
              <LazyFundingProfile open={editing} onClose={() => setEditing(false)} />
            </Suspense>
          )}
          {changeProblem && (
            <p className="rc-notice" data-tone="warning" role="alert">
              {changeProblem}
            </p>
          )}
          {listProblem && (
            <p className="rc-notice" data-tone="warning" role="alert">
              {listProblem}
            </p>
          )}
          {/* The prompt depends on the card, not on the catalog, so it is there from the first paint.
              Its words are drawn before the device draft opens, and its action holds its room until
              then (DescribePrompt), so it reads at once. A checked card takes the line above instead,
              which is shorter, so until the draft opens both are drawn and the page shows one: the
              one the device's flag names, marked before the first paint (describe/checked-hint.ts).
              The build's first view draws both too, so the list does not move (DL-104). The prompt
              keeps one wrapper before and after, so its words are drawn once and are not drawn again,
              later, when the draft opens; once it has, the device's flag no longer decides. */}
          {workspaceId === null && (!catalog.subjectKnown || !catalog.personalized) && (
            <div data-unless-checked-card={catalog.subjectKnown ? undefined : ""}>{prompt}</div>
          )}
          {workspaceId === null && !catalog.subjectKnown && <div data-if-checked-card="">{checkedRoom}</div>}
          {early ? (
            // The first cards, built into the app, while the catalog loads. The catalog's own first
            // cards are these, so it adds cards after them and moves none (DL-139, DL-140).
            <>
              <CardGrid>{early.map(card)}</CardGrid>
              <ListEndHold things={THINGS} />
            </>
          ) : loading || awaitingFit ? (
            // As many shapes as the first batch holds, and the list end's room under them (DL-108).
            // A filtered list that will carry fit lines waits in that shape for the ranking, so its
            // cards arrive once, in their order.
            <>
              <CardGridSkeleton kind="funding" matched={awaitingFit || expectsFit} count={BATCH} />
              <ListEndHold things={THINGS} />
            </>
          ) : selected.length ? (
            <>
              <CardGrid>{selected.slice(0, limit).map(card)}</CardGrid>
              {/* The list fills in as its end comes near; a new search or filter starts its run again (DL-101).
                  Every list with cards has its end, so its room does not come and go (DL-108). */}
              <ListEnd
                key={JSON.stringify(visibleFilters)}
                shown={Math.min(limit, selected.length)}
                total={selected.length}
                things={THINGS}
                more={selected.length > limit}
                onPress={added.pressed}
                onMore={() => setLimit((value) => value + BATCH)}
              />
            </>
          ) : (
            <EmptyState
              title="Nothing matches these filters"
              action={
                <button
                  className="rc-button"
                  data-variant="secondary"
                  type="button"
                  onClick={() => setFilters(emptyFundingFilters)}
                >
                  Clear Filters
                </button>
              }
            >
              Try fewer filters or another search.
            </EmptyState>
          )}
          {import.meta.env.DEV && example && !loading && (
            <Suspense fallback={null}>
              <LazySuggestFund />
            </Suspense>
          )}
        </>
      )}
    </ListLayout>
  );
}
