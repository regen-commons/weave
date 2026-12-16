import { useEffect, useId, useState } from "react";
import type { PublicEvidenceSnapshot } from "@weave/api/matching-contract";
import type { PartnerEntry } from "@weave/api/partner-matcher";
import type { RankedPartnerMatch } from "@weave/api/partner-ranking";
import { AccountFailure } from "../account/client.ts";
import { Card, CardGrid } from "../ui/Card.tsx";
import { availabilityUnknownForAll, entryLine, FIT_BASIS, fitLead, fitStrength, strongestFit } from "./groups.ts";
import { Fit } from "../ui/Fit.tsx";
import { Icon } from "../ui/Icon.tsx";
import { MatchDetails, PartialFitDetails } from "./FitDetails.tsx";
import { MatchingDate } from "./SharingReview.tsx";
import { projectSuggestions, withListingMatches, type ProjectSuggestion } from "./certified-suggestions.ts";
import { matchingRequest, requestPublicEvidence, type NetworkMatch } from "./matching-client.ts";
import { InitiativeShortlistButton, SHORTLIST_FULL, type ShortlistChange } from "../shortlist/ShortlistButton.tsx";
import { CardGridSkeleton } from "../ui/CardSkeleton.tsx";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { projectAddress } from "./public-project.ts";
import { pathTo } from "../routes.ts";
import { partnersWaitingLine, waitingAction } from "../social/words.ts";

type SnapshotState = { workspaceId: string } & (
  | { status: "ready"; snapshot: PublicEvidenceSnapshot }
  | { status: "error"; code: string }
);

/**
 * Partners For You (DL-155, step 5): the draft's kept needs and offers ranked on this device against public projects
 * and other projects' published listings, with the project's own published listings matched on the server.
 * Nothing about the draft leaves the device: the snapshot request names only the workspace, and the server
 * reads the project's listings from Weave's own record. A partner is kept on the device's shortlist.
 */
export function CertifiedSuggestions({ workspaceId, queries, waiting = [], compact, online, onAccessLost }: {
  workspaceId: string;
  queries: readonly PartnerEntry[];
  /**
   * Suggestions from the project page still in pencil. Partner suggestions compare kept needs and
   * offers only, so with none kept these say why the list is empty and where to keep them.
   */
  waiting?: readonly { kind: "needs" | "offers" }[];
  compact: boolean;
  online: boolean;
  onAccessLost?: (code: string) => void;
}) {
  const heading = useId();
  const [loaded, setLoaded] = useState<SnapshotState | null>(null);
  // The server's matches for the project's own published listings. It may fail or find nothing without
  // holding back the device's suggestions.
  const [listed, setListed] = useState<{ workspaceId: string; results: readonly NetworkMatch[] } | null>(null);
  const [shortlistFull, setShortlistFull] = useState(false);
  const [ranked, setRanked] = useState<{
    snapshot: PublicEvidenceSnapshot; queries: typeof queries; matches: RankedPartnerMatch[];
  } | null>(null);
  const hasQueries = queries.length > 0;
  useEffect(() => {
    if (!online || !hasQueries) {
      setLoaded(null);
      setRanked(null);
      return;
    }
    const controller = new AbortController();
    let refresh: ReturnType<typeof setTimeout>;
    function load() {
      setLoaded(null);
      void requestPublicEvidence(workspaceId, controller.signal).then((snapshot) => {
        if (controller.signal.aborted) return;
        setLoaded({ workspaceId, status: "ready", snapshot });
        refresh = setTimeout(load, Math.max(0, Date.parse(snapshot.availableUntil) - Date.now()));
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const code = error instanceof AccountFailure ? error.code : "";
        setLoaded({ workspaceId, status: "error", code });
        if (["sign_in_required", "workspace_access_required", "not_found", "project_authority_required", "project_consent_required"].includes(code))
          onAccessLost?.(code);
      });
    }
    load();
    setListed(null);
    void matchingRequest(workspaceId, "listing_search", {}, controller.signal).then((search) => {
      if (!controller.signal.aborted) setListed({ workspaceId, results: search.results });
    }).catch(() => {
      if (!controller.signal.aborted) setListed({ workspaceId, results: [] });
    });
    return () => {
      controller.abort();
      clearTimeout(refresh);
    };
  }, [workspaceId, hasQueries, online, onAccessLost]);

  const current = online && hasQueries && loaded?.workspaceId === workspaceId ? loaded : null;
  const snapshot = current?.status === "ready" && Date.parse(current.snapshot.availableUntil) > Date.now()
    ? current.snapshot : null;
  useEffect(() => {
    if (!snapshot) return;
    const input = [workspaceId, queries, snapshot.evidence, snapshot.listings] as const;
    let active = true;
    const show = (matches: RankedPartnerMatch[]) => {
      if (active) setRanked({ snapshot, queries, matches });
    };
    let worker: Worker | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      worker?.terminate();
      clearTimeout(timeout);
    };
    const fallback = () => {
      stop();
      void import("./certified-suggestions-rank.ts").then(({ rankCertifiedSuggestions }) => {
        show(rankCertifiedSuggestions(...input));
      });
    };
    try {
      worker = new Worker(new URL("./certified-suggestions-worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<RankedPartnerMatch[]>) => {
        stop();
        show(data);
      };
      worker.onerror = worker.onmessageerror = fallback;
      timeout = setTimeout(fallback, 3000);
      worker.postMessage(input);
    } catch {
      fallback();
    }
    return () => {
      active = false;
      stop();
    };
  }, [workspaceId, snapshot, queries]);

  const ranks = snapshot && ranked?.snapshot === snapshot && ranked.queries === queries ? ranked.matches : null;
  // The server's answer, once it is in: cards wait for it, so its listings never push the device's down.
  const answered = listed?.workspaceId === workspaceId ? listed.results : null;
  const server = answered ?? [];
  // Without the public snapshot the device ranks nothing, but the server's listing matches still stand.
  const failed = current?.status === "error";
  const matches = ranks && answered ? withListingMatches(ranks, answered)
    : failed && server.length ? withListingMatches([], server) : null;
  // Whether one of the server's listing matches is for an entry this draft holds, so it can show.
  const listingShown = server.some(({ evidence, query }) => evidence.type === "listing"
    && queries.some(({ kind, entryId }) => kind === query.kind && entryId === query.entryId));
  const Heading = compact ? "h3" : "h2";
  const PartialHeading = compact ? "h4" : "h3";
  const onShortlist = (change: ShortlistChange) => setShortlistFull(change === "full");
  const renderCards = (level: 3 | 4 | 5 | 6, group: "matches" | "partial" = "matches") => {
    // A project that fits several entries within this group shows once, naming each.
    const projects = matches ? projectSuggestions(matches.filter((match) => !!match.partial === (group === "partial")), queries, compact ? 2 : undefined) : [];
    if (!projects.length) return null;
    const Title = `h${level}` as const;
    return (
      <CardGrid>
        {projects.map((project) => (
          <li key={project.id}><ProjectCard project={project} Title={Title} onShortlist={onShortlist} /></li>
        ))}
      </CardGrid>
    );
  };
  const cards = renderCards(compact ? 4 : 3);
  const partialCards = renderCards(compact ? 5 : 4, "partial");
  return (
    <section className="rc-stack" aria-labelledby={heading}>
      <Heading id={heading} className="rc-heading" data-size="section">Partners For You</Heading>
      {shortlistFull && <p className="rc-notice" data-tone="warning" role="status">{SHORTLIST_FULL}</p>}
      {!hasQueries ? (waiting.length ? (
        <>
          <p>{partnersWaitingLine(waiting)}</p>
          <div className="rc-action-bar">
            <ButtonLink href={pathTo(waiting[0]!.kind)} variant="secondary" size="sm">{waitingAction(waiting)}</ButtonLink>
          </div>
        </>
      ) : <p>Keep an open need or offer to see suggestions.</p>)
        : !online ? <p>Reconnect to check public Certified evidence.</p>
        : current?.status === "error" ? (
          <>
            <p role="status">{["not_found", "project_not_found", "workspace_access_required"].includes(current.code)
              ? "Link an available Certified project to see suggestions."
              : current.code === "project_consent_required" ? "Confirm Certified project access to see suggestions."
                : "Public Certified evidence is unavailable right now."}</p>
            {matches && cards}
          </>
        ) : !matches ? <CardGridSkeleton kind="certified-partner" count={compact ? 2 : 3} label="Checking public Certified evidence" /> : (
          <>
            <p className="rc-meta">
              Compared on this device with a limited set of public Certified projects and their public needs and offers.
              {listingShown && " Your own public needs and offers were also compared with other initiatives' on Weave."}
              {snapshot?.status === "stale" && " The index may be out of date."}
              {snapshot?.status === "partial" && " The index is incomplete."}
              {snapshot?.truncated && " More projects are indexed."}
              {snapshot?.indexedAt && <> Last full check <MatchingDate value={snapshot.indexedAt} />.</>}
            </p>
            {/* Matches for an entry this draft no longer holds show no card, so the line follows what is drawn. */}
            {!cards && !partialCards && <p>No matches in this collection.</p>}
            {cards}
            {partialCards && (
              <section className="rc-section" aria-labelledby={`${heading}-partial`}>
                <PartialHeading className="rc-heading" data-size="section" id={`${heading}-partial`}>Partial Fits</PartialHeading>
                {partialCards}
              </section>
            )}
          </>
        )}
    </section>
  );
}

/**
 * One project (DL-052, DL-064): how strong its best fit is, each of the person's needs and offers it
 * fits and which way, and why each fits on request. The project's own words are on its own page, not on
 * the card. Its name often runs long, so its title keeps three lines.
 */
function ProjectCard({ project, Title, onShortlist }: {
  project: ProjectSuggestion; Title: "h3" | "h4" | "h5" | "h6";
  /** Hears each press of the card's shortlist bookmark, where a partner is kept on this device (DL-155, step 5). */
  onShortlist(change: ShortlistChange): void;
}) {
  // The project opens at its Weave address, as on Initiatives (DL-136). One without an address shows no
  // link: its record's raw data is no page to read (DL-154).
  const address = projectAddress(project.id);
  const several = project.fits.length > 1;
  const strength = strongestFit(project.fits.map(({ match }) => fitStrength(match.evidenceKind, match.reciprocal)));
  const onlyPartial = project.fits.every(({ match }) => match.partial);
  const unknownForAll = availabilityUnknownForAll(project.fits);
  return (
    <Card titleLines={3}>
      <Fit level={strength} explanation={onlyPartial ? "Public evidence covers part of the need." : FIT_BASIS[strength]}
        label={onlyPartial ? "Partial fit" : undefined} />
      <Title className="rc-card-title">{project.name}</Title>
      {/* Only a project with a Weave address can be kept (DL-153); the button draws nothing for any other. */}
      <InitiativeShortlistButton project={{ uri: project.id, name: project.name }} place="card" onChange={onShortlist} />
      <ul className="rc-reasons">
        {project.fits.map(({ query, match }) => {
          const { direction, lead } = fitLead(match.evidenceKind);
          return (
            <li className="rc-reason" key={`${query.kind}:${query.entryId}`}>
              <Icon name={direction === "they-offer" ? "offer" : "need"} size="sm" />
              <span>
                {match.partial ? "They cover part of your need" : lead}: <strong>{String(query.value.title)}</strong>
                {!unknownForAll && match.unknowns.includes("availability") && ". Availability is unknown."}
              </span>
            </li>
          );
        })}
      </ul>
      {project.fits.map(({ query, match }) => match.partial && <PartialFitDetails key={query.entryId} partial={match.partial} />)}
      {unknownForAll && <p className="rc-meta">Availability is unknown.</p>}
      <details className="rc-stack">
        <summary>{several ? "Why these fit" : "Why this fits"}</summary>
        {project.fits.map(({ query, match }) => (
          <div className="rc-stack" key={`${query.kind}:${query.entryId}`}>
            {several && <p><strong>{entryLine(query.kind, String(query.value.title))}</strong></p>}
            <MatchDetails match={match} />
          </div>
        ))}
      </details>
      {address && (
        <div className="rc-action-bar">
          <ButtonLink href={address} variant="secondary">
            Open Initiative<span className="rc-visually-hidden">: {project.name}</span>
          </ButtonLink>
        </div>
      )}
    </Card>
  );
}
