import { SocialAction } from "../social/Action.tsx";
import { useSocialFixture } from "../social/context.tsx";
import { partnerAccessOf } from "../social/fixture.ts";
import { useEffect, useMemo, useState } from "react";
import { ACCESS, effectiveAccess } from "../../../../dist/domain.mjs";
import { fundingSourceUrl } from "../funding/source.ts";
import type { FundingLead } from "@weave/api/record-first-view";
import { entryFund, fundingOverview } from "../funding/entry-fund.ts";
import { readBrowsing, readFundingWorkspace } from "../funding/query.ts";
import { useComparison } from "../initiative/use-comparison.ts";
import { RecordComparison } from "../ui/RecordComparison.tsx";
import { RecordDescription, RecordOverview } from "../ui/RecordOverview.tsx";
import { Icon } from "../ui/Icon.tsx";
import { deadlineSentence, disputedSentence } from "../funding/deadline.ts";
import { useOpportunityEntry } from "../funding/use-catalog.ts";
import { fundingFixture, teamFixture, type FixtureContext } from "../fixtures.ts";
import { useDraft } from "../describe/use-draft.ts";
import { fullDate } from "../dates.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { DetailSheet, RecordLead, RecordSkeleton, recordSectionLevel, type Presentation, type SheetState } from "../ui/DetailSheet.tsx";
import { sectionTag } from "../ui/section-level.ts";
import { ShareMenu } from "../ui/ShareMenu.tsx";
import { fundShare } from "../record-share.ts";
import { TeamSlots } from "../ui/TeamSlots.tsx";
import { FitLine } from "../ui/Fit.tsx";
import { LinesSkeleton } from "../ui/CardSkeleton.tsx";
import { DescribeDoor } from "../ui/DescribePrompt.tsx";
import { recordFirstView } from "../record-first-view.ts";
import { FundShortlistButton, SHORTLIST_FULL, SHORTLIST_NOT_KEPT } from "../shortlist/ShortlistButton.tsx";
import { useFundShortlist } from "../shortlist/use-shortlist.ts";

/** Keep the server's facts on screen while the catalog worker loads the full entry. */
function FundingIntro({ lead, description }: { lead: FundingLead; description: string }) {
  return (
    <>
      <RecordOverview kind="funding" label={lead.label} value={lead.value}>
        {lead.deadline && <p className="rc-meta">{lead.deadline}</p>}
      </RecordOverview>
      <RecordDescription passages={[description]} />
      <div className="rc-record-facts">
        <p><Icon name="place" size="sm" />{lead.place}</p>
        <p><Icon name="people" size="sm" />{lead.applicants}</p>
        {lead.requirement && <p data-tone="warning"><Icon name="alert" size="sm" />{lead.requirement}</p>}
      </div>
    </>
  );
}

/**
 * One funding opportunity, opened over the page the person was on. `search` is the query it was
 * opened with, kept so the sheet shows the same program while it leaves.
 */
export function Opportunity({
  fundId,
  search,
  fixture,
  sheet,
  presentation = "sheet",
}: {
  fundId: string;
  search: string;
  fixture?: FixtureContext;
  sheet: SheetState;
  /** Over the page it was opened from, or a page of its own when opened from a link. */
  presentation?: Presentation;
}) {
  const social = useSocialFixture();
  const example = useMemo(
    () => (import.meta.env.DEV && fixture ? fundingFixture(fixture) : undefined),
    [fixture?.state, fixture?.scenario],
  );
  // Opened from Funding with No initiative chosen, the fund is not compared either (DL-129).
  const browsing = readBrowsing(search);
  const workspaceId = readFundingWorkspace(search);
  const comparison = useComparison({ browsing, workspaceId });
  const query = new URLSearchParams(search);
  const programId = query.get("program"),
    team = query.get("team");
  const catalog = useOpportunityEntry(fundId, programId, example, comparison.card, {
    compare: !!comparison.card?.confirmed?.description.trim(),
  });
  const device = useDraft();
  const [retried, setRetried] = useState(false);
  const shortlist = useFundShortlist();
  const [shortlistFull, setShortlistFull] = useState(false);
  const entry = catalog.entry;
  // Opened from a link, the page came with the fund's heading and summary, which stay while it loads.
  const firstView = presentation === "page" ? recordFirstView(`/funding/${fundId}`, programId) : undefined;
  const title = catalog.loading
    ? (firstView?.title ?? "Opening Opportunity")
    : (entry?.program?.name ?? entry?.fund.displayName ?? "Opportunity Not Available");
  useEffect(() => {
    if (sheet.open || presentation === "page") document.title = `${title} | Weave`;
  }, [title, sheet.open, presentation]);
  // Under a page's own heading the sections are the next level down; in a sheet, under its title.
  const Section = sectionTag(recordSectionLevel(presentation));
  if (catalog.loading || !entry)
    return (
      <DetailSheet title={title} state={sheet} presentation={presentation}>
        {catalog.loading ? (
          <>
            {firstView && <RecordLead summary={firstView.funding ? "" : firstView.summary} />}
            {firstView?.funding && <FundingIntro lead={firstView.funding} description={firstView.summary} />}
            <RecordSkeleton label="Opening the catalog copy" />
          </>
        ) : (
          <>
            <p>
              {catalog.error ||
                "This fund or exact program is not in this catalog copy. No other call has been substituted."}
            </p>
            <div className="rc-action-bar">
              <button className="rc-button" data-variant="secondary" type="button" onClick={catalog.retry}>
                Try Again
              </button>
            </div>
          </>
        )}
      </DetailSheet>
    );
  const fund = entryFund(entry.fund, entry.program),
    program = entry.program,
    result = catalog.results?.find((value) => value.documentId === entry.id);
  const access = effectiveAccess(fund);
  // One way out to the funder: the program's own page where one was checked, otherwise the fund's.
  const url =
    program?.evidence.map((evidence) => fundingSourceUrl(fund, evidence.url)).find(Boolean) ||
    fundingSourceUrl(fund, fund.evidenceUrl);
  const conditions = catalog.conditions;
  const researchDate = catalog.researchDate;
  const asks = import.meta.env.DEV && example && team ? teamFixture(team) : null;
  const funding = comparison.card?.funding;
  const { lead, awardNote } = fundingOverview(fund, program, conditions);
  const applicants = program?.applicants;
  const fundingActions = (
    <ShareMenu
      share={fundShare({ id: entry.fund.id, name: entry.fund.displayName }, program ? { id: program.id, name: program.name } : null)}
      primary={url ? (
        <ButtonLink href={url} variant="primary"><Icon name="globe" />Funder’s Page</ButtonLink>
      ) : null}
      before={<FundShortlistButton entry={entry} name={title} place="button" onChange={(change) => setShortlistFull(change === "full")} />}
      note={shortlistFull ? SHORTLIST_FULL : !shortlist.kept && shortlist.items.length ? SHORTLIST_NOT_KEPT : ""}
    />
  );
  return (
    <DetailSheet title={title} state={sheet} presentation={presentation} footer={fundingActions}>
      {(fixture?.state === "offline" || !navigator.onLine) && (
        <p className="rc-notice" data-tone="info">
          Showing the bundled catalog copy. The funder's page needs a connection.
        </p>
      )}
      {(catalog.error || (fixture?.state === "error" && !retried)) && (
        <section className="rc-notice" data-tone="warning">
          <div className="rc-notice-body">
            <p>{catalog.error || "The update failed. The catalog copy remains below."}</p>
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
      <p className="rc-card-meta">
        {title !== fund.displayName && <span>{fund.displayName} </span>}
        <span data-open={access === "open" || access === "rolling" || undefined}>{ACCESS[access]?.label ?? "Route unverified"}</span>
      </p>
      <FundingIntro lead={lead} description={fund.description} />
      {comparison.empty && <div className="rc-action-bar"><DescribeDoor variant="secondary" /></div>}
      <RecordComparison comparison={comparison} title="How It Fits" prompt="Choose one of your initiatives to see how this fits.">
        {catalog.ranking ? (
          <LinesSkeleton label="Comparing your card on this device" lines={2} />
        ) : result ? (
          <>
            <div className="rc-comparison-result">
              <FitLine result={result} />
              <details>
                <summary>How we compared</summary>
                <div className="rc-stack">
                  <p>{result.readiness.label}</p>
                  <p>Fit reflects shared topics and place, not eligibility.</p>
                  <p className="rc-meta">Compared on this device.</p>
                </div>
              </details>
            </div>
            {result.thematicFit.evidenceTerms.length > 0 && (
              <p className="rc-meta">In common: {result.thematicFit.evidenceTerms.join(", ")}</p>
            )}
            {result.activeLimits.length > 0 && (
              <ul className="rc-reasons">
                {result.activeLimits.map((limit, index) => <li key={index}>{limit.reason}</li>)}
              </ul>
            )}
            {(funding?.form.goalMin || funding?.form.goalMax) && <p className="rc-meta">{result.award}</p>}
          </>
        ) : !catalog.error && (
          <p className="rc-meta">{catalog.personalized
            ? "This opportunity hasn’t been compared yet."
            : "Check the initiative’s description before comparing funding."}</p>
        )}
      </RecordComparison>
      <details className="rc-record-details" key={comparison.value}>
        <summary>Before you apply{fund.verifiedOn && <span className="rc-meta">Checked {fullDate(fund.verifiedOn)}</span>}</summary>
        <div className="rc-stack">
          <dl className="rc-facts">
            <div>
              <dt>Who can apply</dt>
              <dd>{applicants
                ? [...applicants.requirements, ...applicants.exclusions].join(" ") || "Requirements not verified"
                : "Funding offer has no researched program terms."}</dd>
            </div>
            {program && program.geography.exclusions.length > 0 && (
              <div><dt>Excluded locations</dt><dd>{program.geography.exclusions.join(", ")}</dd></div>
            )}
            <div><dt>Application route</dt><dd>{program?.application.note || fund.timing || "Route unverified"}</dd></div>
            {fund.deadlineDate && <div><dt>Closing time</dt><dd>{deadlineSentence(fund.deadlineDate, fund.deadlineInstant)}</dd></div>}
            {fund.deadlineCandidates && <div><dt>Closing time</dt><dd>{disputedSentence(fund)}</dd></div>}
            {awardNote && <div><dt>Award terms</dt><dd>{awardNote}</dd></div>}
          </dl>
          <p className="rc-meta">Check eligibility with the funder before you apply.</p>
          {conditions.map((condition) => {
            const key = `${fund.id}::${program!.id}::${condition.id}`,
              answer = funding?.programAnswers[key];
            return (
              <div className="rc-field" key={condition.id}>
                {!comparison.canEdit ? <p>{condition.requirement}</p> : (
                  <label htmlFor={`condition-${condition.id}`}>{condition.requirement}</label>
                )}
                <p className="rc-hint">
                  {condition.kind === "priority" ? "Priority criterion" : "Prerequisite"}, checked{" "}
                  {fullDate(condition.checkedOn)}. Your answer is self-reported, not eligibility approval.
                </p>
                {!comparison.canEdit ? (
                  <p>{!funding ? "Choose an initiative to see its answer." : answer?.sourceCheckedOn === condition.checkedOn
                    ? answer.answer === "yes" ? "Answered yes." : "Answered no."
                    : "No current answer."}</p>
                ) : (
                  <select
                    className="rc-input"
                    id={`condition-${condition.id}`}
                    value={answer?.sourceCheckedOn === condition.checkedOn ? answer.answer : ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      device.controller.change((current) => {
                        if (current.id !== comparison.card?.id) return current;
                        const answers = { ...current.funding.programAnswers };
                        if (value)
                          answers[key] = {
                            answer: value as "yes" | "no",
                            sourceCheckedOn: condition.checkedOn,
                          };
                        else delete answers[key];
                        return {
                          ...current,
                          funding: { ...current.funding, programAnswers: answers },
                          updatedAt: new Date().toISOString(),
                        };
                      });
                    }}
                  >
                    <option value="">Not answered</option>
                    <option value="yes">Yes, according to our records</option>
                    <option value="no">No</option>
                  </select>
                )}
              </div>
            );
          })}
          {program?.unknowns.length ? (
            <>
              <Section className="rc-card-title">What Still Needs Checking</Section>
              <ul className="rc-reasons">
                {program.unknowns.map((unknown, index) => <li key={index}>{unknown}</li>)}
              </ul>
            </>
          ) : null}
          <p className="rc-meta">
            {fund.verifiedOn ? `Sources checked ${fullDate(fund.verifiedOn)}` : "Source date not verified"}.
            {researchDate ? ` Latest catalog check ${fullDate(researchDate)}.` : " Latest catalog check date unknown."}
          </p>
          {import.meta.env.DEV && example && (
            <SocialAction intent={{ kind: "remind", id: entry.program?.id ?? fundId, name: title }} />
          )}
        </div>
      </details>
      {!url && <p className="rc-meta">The source link needs checking, so no link is offered.</p>}
      {fixture?.state === "loading" && !retried ? (
        <section className="rc-stack">
          <LinesSkeleton label="Opening team slots" lines={2} />
          <button className="rc-button" data-variant="secondary" type="button" onClick={() => setRetried(true)}>
            Show Team Slots
          </button>
        </section>
      ) : asks?.length ? (
        <TeamSlots asks={asks} shared={!!social && partnerAccessOf(social.state) === "network" && team !== "private"} />
      ) : null}
    </DetailSheet>
  );
}
