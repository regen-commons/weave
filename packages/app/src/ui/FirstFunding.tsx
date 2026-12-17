import { useState } from "react";
import { useCatalog, type FundingSubject } from "../funding/use-catalog.ts";
import { catalogEntries } from "../funding/catalog.ts";
import { fundingFits, fundingFitsLine, workspaceFundingSearch } from "../funding/select.ts";
import { SHORTLIST_FULL, SHORTLIST_NOT_KEPT, type ShortlistChange } from "../shortlist/ShortlistButton.tsx";
import { ShortlistCount } from "../shortlist/ShortlistCount.tsx";
import { firstAddOfVisit, useFundShortlist } from "../shortlist/use-shortlist.ts";
import { CardGrid } from "./Card.tsx";
import { CardGridSkeleton } from "./CardSkeleton.tsx";
import { OpportunityCard } from "./OpportunityCard.tsx";
import { ButtonLink } from "./ButtonLink.tsx";

/**
 * Funding That Fits on an initiative's own page: the two strongest fits in Funding's own order, each
 * with its fit line and what it still needs checking, and how many more may fit (DL-141). It reads
 * the ranking Funding sorts with (`fundingFits`), so the two never disagree.
 */
export function FirstFunding({ workspace }: { workspace?: { subject: FundingSubject; id: string } }) {
  const subject = workspace?.subject;
  const search = workspace ? workspaceFundingSearch(workspace.id) : undefined;
  const { bundle, results, loading, ranking, error, retry, personalized } = useCatalog(undefined, subject);
  const shortlist = useFundShortlist();
  const [shortlistFull, setShortlistFull] = useState(false);
  const [told, setTold] = useState(false);
  const fits = bundle && results ? fundingFits(catalogEntries(bundle), results) : null;
  // A checked card is compared as soon as the catalog is here; until its ranking lands it is still
  // loading, never "not compared", even for the moment between the two.
  const waiting = loading || ranking || (personalized && !results && !error);
  // Funding opens on the same ranking, so the link offers more of these fits where there are more
  // than the two shown; otherwise it is the whole catalog, and says so.
  const more = !!fits && fits.well + fits.possible > fits.first.length;
  const shortlistProblem = shortlistFull ? SHORTLIST_FULL : !shortlist.kept && shortlist.items.length ? SHORTLIST_NOT_KEPT : "";
  function shortlistChanged(change: ShortlistChange) {
    setShortlistFull(change === "full");
    if (change === "added" && firstAddOfVisit()) setTold(true);
  }
  return (
    <>
      {waiting ? (
        // The two cards' shapes and the count line's room, so the block is its loaded height and
        // what follows it on the page does not move when the ranking lands (DL-108).
        <>
          <CardGridSkeleton kind="funding" matched count={2} label="Comparing your card with funding on this device" />
          <p aria-hidden="true">
            <span className="rc-skeleton" data-shape="hold">
              {fundingFitsLine({ well: 26, possible: 0 })}
            </span>
          </p>
        </>
      ) : error ? (
        <section className="rc-notice" data-tone="warning">
          <div className="rc-notice-body">
            <p>{error}</p>
            <button className="rc-button" data-variant="secondary" onClick={retry}>
              Try Again
            </button>
          </div>
        </section>
      ) : fits && fits.first.length ? (
        <>
          {shortlistProblem && <p className="rc-notice" data-tone="warning" role="alert">{shortlistProblem}</p>}
          <CardGrid>
            {fits.first.map(({ entry, result }) => (
              <li key={entry.id}>
                <OpportunityCard entry={entry} search={search} result={result} level={3} onShortlist={shortlistChanged} />
              </li>
            ))}
          </CardGrid>
          <p>
            {fundingFitsLine(fits)}
            <span role="status">
              {(told || shortlist.items.length > 0) && (
                <>
                  {" "}
                  <ShortlistCount kind="funds" told={told} />
                </>
              )}
            </span>
          </p>
        </>
      ) : (
        <p>{fits ? fundingFitsLine(fits) : "This card is not compared with funding yet."}</p>
      )}
      <ButtonLink href={search ? `/funding?${search}` : "/funding"} variant="secondary">
        {more ? "See More Funds That Fit" : "Browse All Funding"}
      </ButtonLink>
    </>
  );
}
