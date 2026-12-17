import { useEffect, useMemo, useState } from "react";
import type { PublicInitiative, PublicInitiativeLink, PublicSupportListing } from "@weave/api/public-initiative-contract";
import { CAPITALS } from "../capitals.ts";
import { useComparison } from "../initiative/use-comparison.ts";
import { RecordDescription, RecordOverview } from "../ui/RecordOverview.tsx";
import { RecordComparison } from "../ui/RecordComparison.tsx";
import { LinesSkeleton } from "../ui/CardSkeleton.tsx";
import type { ProjectSuggestion } from "./certified-suggestions.ts";
import { initiativeShare } from "../record-share.ts";
import { pathTo } from "../routes.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { DetailSheet, RecordLead, RecordSkeleton, type Presentation, type SheetState } from "../ui/DetailSheet.tsx";
import { DescribeDoor } from "../ui/DescribePrompt.tsx";
import { Fit } from "../ui/Fit.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Link } from "../router.tsx";
import { ShareMenu } from "../ui/ShareMenu.tsx";
import { InitiativeShortlistButton, SHORTLIST_FULL } from "../shortlist/ShortlistButton.tsx";
import { entryLine, FIT_BASIS, fitLead, fitStrength, strongestFit } from "./groups.ts";
import { MatchDetails, PartialFitDetails } from "./FitDetails.tsx";
import { missingLine, projectAddress, projectPassages, rememberedProject, requestPublicProject } from "./public-project.ts";
import { projectFit, publishedSubject } from "./public-project-fit.ts";
import { keyLabel, type PublicProjectCard } from "./public-projects.ts";
import { MatchingDate } from "./SharingReview.tsx";
import { recordFirstView } from "../record-first-view.ts";
import { Tag } from "../ui/Tag.tsx";
import { publicAsk, requestPublicInitiative, type InitiativeLookup } from "./public-initiative.ts";

type Loaded =
  | { status: "loading" }
  | { status: "found"; card: PublicProjectCard }
  | { status: "missing" }
  | { status: "off" }
  | { status: "failed" };

/**
 * One public Certified project at its Weave address (22 November 2026): who shared it and where, its own
 * words, whether it could partner with the person's initiative, how to reach it, and Share. A card the
 * person opened from a list shows at once; a link loads the one card from the list.
 */
export function PublicProjectRecord({ uri, sheet, presentation }: { uri: string; sheet: SheetState; presentation: Presentation }) {
  const [loaded, setLoaded] = useState<Loaded>(() => {
    const card = rememberedProject(uri);
    return card ? { status: "found", card } : { status: "loading" };
  });
  useEffect(() => {
    if (loaded.status !== "loading") return;
    const controller = new AbortController();
    requestPublicProject(uri, controller.signal).then(
      (lookup) => {
        if (!controller.signal.aborted) setLoaded(lookup);
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ status: "failed" });
      },
    );
    return () => controller.abort();
  }, [uri, loaded.status]);
  // Opened from a link, the page came with the initiative's heading and summary, which stay while it loads.
  const path = projectAddress(uri);
  const firstView = presentation === "page" && path ? recordFirstView(path) : undefined;
  const title =
    loaded.status === "found"
      ? loaded.card.name
      : loaded.status === "loading"
        ? (firstView?.title ?? "Opening Initiative")
        : "Initiative Not Available";
  useEffect(() => {
    if (sheet.open || presentation === "page") document.title = `${title} | Weave`;
  }, [title, sheet.open, presentation]);
  const card = loaded.status === "found" ? loaded.card : null;
  const [detail, retry] = useInitiativeDetail(card?.uri);
  const links = detail.status === "found" ? detail.initiative.project.publisherLinks : [];
  const [primary] = links;
  const [shortlistFull, setShortlistFull] = useState(false);
  const footer = card && path ? (
    <ShareMenu
      share={initiativeShare({ name: card.name, path })}
      primary={primary ? (
        <ButtonLink href={primary.url} variant="primary"><Icon name="globe" /><span data-label="">{primary.label}</span></ButtonLink>
      ) : null}
      before={<InitiativeShortlistButton project={card} place="button" onChange={change => setShortlistFull(change === "full")} />}
      note={shortlistFull ? SHORTLIST_FULL : ""}
    />
  ) : null;
  return (
    <DetailSheet title={title} state={sheet} presentation={presentation} footer={footer}>
      {loaded.status === "loading" ? (
        <>
          {firstView && <RecordLead summary={firstView.summary} />}
          <RecordSkeleton label="Loading initiative" />
        </>
      ) : loaded.status === "failed" ? (
        <section className="rc-notice" data-tone="warning">
          <div className="rc-notice-body">
            <p className="rc-notice-title">The initiative did not load</p>
            <p>{navigator.onLine ? "Weave could not reach the list of initiatives." : "You are offline."}</p>
            <button
              type="button"
              className="rc-button"
              data-variant="secondary"
              onClick={() => setLoaded({ status: "loading" })}
            >
              Try Again
            </button>
          </div>
        </section>
      ) : loaded.status === "missing" || loaded.status === "off" ? (
        <>
          <p>{missingLine(loaded.status)}</p>
          <div className="rc-action-bar">
            <ButtonLink href={pathTo("initiatives")} variant="secondary">
              See All Initiatives
            </ButtonLink>
          </div>
        </>
      ) : (
        <ProjectBody card={loaded.card} detail={detail} retry={retry} links={links} />
      )}
    </DetailSheet>
  );
}

type Detail = { status: "loading" } | InitiativeLookup | { status: "failed" };

/**
 * The initiative's own answer (`/api/public-initiative`), asked for on every opening, from a link or from the
 * list, and never kept: only current, confirmed public needs and offers of exactly this project are shown, so
 * one withdrawn or expired since is gone when the page opens again.
 */
function useInitiativeDetail(uri: string | undefined): [Detail, () => void] {
  const [detail, setDetail] = useState<Detail>({ status: "loading" });
  useEffect(() => {
    if (!uri || detail.status !== "loading") return;
    const controller = new AbortController();
    requestPublicInitiative(uri, controller.signal).then(
      (lookup) => { if (!controller.signal.aborted) setDetail(lookup); },
      () => { if (!controller.signal.aborted) setDetail({ status: "failed" }); },
    );
    return () => controller.abort();
  }, [uri, detail.status]);
  return [detail, () => setDetail({ status: "loading" })];
}

/** A fresh public answer supplies both the rows on screen and the evidence compared with them. */
function ProjectBody({ card, detail, retry, links }: {
  card: PublicProjectCard; detail: Detail; retry: () => void; links: readonly PublicInitiativeLink[];
}) {
  const comparison = useComparison({ projectUri: card.uri });
  const found = detail.status === "found" ? detail.initiative : null;
  const project = found?.project;
  const passages = project?.description.length ? project.description : projectPassages(card);
  const byline = [project?.publisher ?? card.publisher, ...(project?.organizationTypes.map(keyLabel) ?? [])].filter(Boolean);
  const place = project?.place ?? card.place;
  const focus = project?.focus.map(keyLabel) ?? [];
  const moreFocus = place ? focus : focus.slice(1);
  const { card: own, published } = comparison;
  const fit = useMemo(() => {
    if (!found || (!own && !published)) return null;
    const subject = published ? publishedSubject(published) : own && {
      id: own.id,
      revision: 0,
      needs: own.needs.items.filter(item => item.decision === "kept"),
      offers: own.offers.items.filter(item => item.decision === "kept"),
      card: own.confirmed,
    };
    return subject ? projectFit(card, subject, Date.now(), found) : null;
  }, [card, found, own, published]);
  const pairs = new Set(fit?.fits.flatMap(({ match }) =>
    match.evidence.type === "listing" ? [match.evidence.uri] : []));
  return (
    <>
      {byline.length > 0 && <p className="rc-card-meta">{byline.join(", ")}</p>}
      {(place || focus.length > 0) && (
        <RecordOverview kind="initiative" value={place || focus[0]!}>
          {moreFocus.length > 0 && (
            <p className="rc-meta"><Icon name="sprout" size="sm" /> {moreFocus.join(", ")}</p>
          )}
        </RecordOverview>
      )}
      <RecordDescription passages={passages} />
      {detail.status === "loading" ? (
        <LinesSkeleton label="Checking public needs and offers" lines={2} />
      ) : detail.status === "failed" ? (
        <section className="rc-notice" data-tone="warning" aria-label="Needs and offers">
          <div className="rc-notice-body">
            <p>{navigator.onLine ? "Weave couldn’t check the latest needs and offers." : "Reconnect to check the latest needs and offers."}</p>
            <button type="button" className="rc-button" data-variant="secondary" onClick={retry}>Try Again</button>
          </div>
        </section>
      ) : found ? (
        <>
          <RecordComparison comparison={comparison}>
            {fit ? <ProjectFitPanel fit={fit} initiative={found} /> :
              <p className="rc-meta">{comparison.choice?.name} has no open needs or offers to compare.</p>}
          </RecordComparison>
          {(["needs", "offers"] as const).map(kind =>
            found[kind].filter(entry => !pairs.has(entry.uri)).map(entry => (
              <details className="rc-record-details" key={entry.uri}>
                <summary>
                  <Icon name={kind === "needs" ? "need" : "offer"} />
                  <span>{kind === "needs" ? "They need" : "They offer"} <strong>{entry.title}</strong></span>
                </summary>
                <ListingTerms listing={entry} />
              </details>
            )),
          )}
          {comparison.empty && <div className="rc-action-bar"><DescribeDoor variant="secondary" /></div>}
        </>
      ) : null}
      {links.length > 1 && (
        <div className="rc-action-bar">
          {links.slice(1).map(link => <Link key={link.url} href={link.url}>{link.label}</Link>)}
        </div>
      )}
      <details className="rc-record-details">
        <summary>About this project<span className="rc-meta">Checked <MatchingDate value={project?.checkedAt ?? card.checkedAt} /></span></summary>
        <div className="rc-stack">
          <p className="rc-meta">
            Shared on Certified on <MatchingDate value={project?.sharedAt ?? card.sharedAt} />.
            Last checked on <MatchingDate value={project?.checkedAt ?? card.checkedAt} />.
          </p>
          {!!(found?.needs.length || found?.offers.length) && (
            <p className="rc-meta">Weave confirmed these public listings on the project’s Certified record.</p>
          )}
          <Link href={card.sourceUrl}>Open the raw record (JSON)</Link>
        </div>
      </details>
    </>
  );
}

function ListingTerms({ listing }: { listing: PublicSupportListing }) {
  const ask = publicAsk(listing);
  return (
    <div className="rc-stack">
      {ask.description && <p className="rc-prose">{ask.description}</p>}
      <p className="rc-meta">{ask.terms}</p>
      {ask.capitals.length > 0 && (
        <div className="rc-tag-list">
          {CAPITALS.filter(capital => ask.capitals.includes(capital.key)).map(capital =>
            <Tag key={capital.key} capital={capital} />)}
        </div>
      )}
    </div>
  );
}

function ProjectFitPanel({ fit, initiative }: { fit: ProjectSuggestion; initiative: PublicInitiative }) {
  if (!fit.fits.length) return <p className="rc-meta">No clear fit with this initiative’s public work or listings.</p>;
  const strength = strongestFit(fit.fits.map(({ match }) => fitStrength(match.evidenceKind, match.reciprocal)));
  const onlyPartial = fit.fits.every(({ match }) => match.partial);
  return (
    <>
      <div className="rc-comparison-result">
        <Fit level={strength} explanation={onlyPartial ? "Public evidence covers part of the need." : FIT_BASIS[strength]}
          label={onlyPartial ? "Partial fit" : undefined} />
        <details>
          <summary>Why this fits</summary>
          <div className="rc-stack">
            {fit.fits.map(({ query, match }) => (
              <div className="rc-stack" key={`${query.kind}:${query.entryId}`}>
                <strong>{entryLine(query.kind, String(query.value.title))}</strong>
                {match.evidence.type === "public" && <blockquote className="rc-prose">{match.evidence.passage}</blockquote>}
                {match.partial && <PartialFitDetails partial={match.partial} />}
                <MatchDetails match={match} />
              </div>
            ))}
            <p className="rc-meta">Weave compared these on this device.</p>
          </div>
        </details>
      </div>
      {fit.fits.map(({ query, match }) => {
        const key = `${query.kind}:${query.entryId}`;
        const evidence = match.evidence;
        if (evidence.type !== "listing") return (
          <p key={key} className="rc-meta">
            {match.partial ? "They cover part of your need" : fitLead(match.evidenceKind).lead}: {String(query.value.title)}.
            {" "}{query.kind === "need" ? "Check availability with them." : "They haven’t asked for this."}
          </p>
        );
        const theyNeed = query.kind === "offer";
        const item = (theyNeed ? initiative.needs : initiative.offers).find(entry => entry.uri === evidence.uri);
        return (
          <details className="rc-exchange" key={key}>
            <summary>
              <span>{theyNeed ? "They need" : "They offer"}<strong>{evidence.title}</strong></span>
              <Icon name="connection" />
              <span>{theyNeed ? "You offer" : "You need"}<strong>{String(query.value.title)}</strong></span>
            </summary>
            {item && <ListingTerms listing={item} />}
          </details>
        );
      })}
    </>
  );
}
