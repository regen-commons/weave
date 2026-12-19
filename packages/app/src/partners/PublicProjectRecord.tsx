import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  publicInitiativeImageUrl, type PublicInitiativeLink, type PublicInitiativeWork,
} from "@weave/api/public-initiative-contract";
import { useComparison } from "../initiative/use-comparison.ts";
import { RecordDescription, RecordOverview } from "../ui/RecordOverview.tsx";
import { RecordAsks } from "../ui/RecordAsks.tsx";
import { RecordComparison } from "../ui/RecordComparison.tsx";
import { LinesSkeleton } from "../ui/CardSkeleton.tsx";
import { initiativeShare } from "../record-share.ts";
import { pathTo } from "../routes.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { DetailSheet, RecordLead, RecordSkeleton, type Presentation, type SheetState } from "../ui/DetailSheet.tsx";
import { DescribeDoor } from "../ui/DescribePrompt.tsx";
import { Heading } from "../ui/Heading.tsx";
import { StepLayout } from "../ui/layouts.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Media } from "../ui/Media.tsx";
import { Link, openInFull } from "../router.tsx";
import { ShareMenu } from "../ui/ShareMenu.tsx";
import { InitiativeShortlistButton, SHORTLIST_FULL } from "../shortlist/ShortlistButton.tsx";
import { AlignFit, AlignList, AskDetails, type AskOpened } from "./Alignment.tsx";
import { alignedFirst, alignments } from "./alignment.ts";
import { missingLine, projectAddress, projectPassages, rememberedProject, requestPublicProject } from "./public-project.ts";
import { projectFit, publishedSubject } from "./public-project-fit.ts";
import { keyLabel, type PublicProjectCard } from "./public-projects.ts";
import { MatchingDate } from "./SharingReview.tsx";
import { recordFirstView } from "../record-first-view.ts";
import { useSectionTag } from "../ui/section-level.ts";
import {
  foundedYear, ownWords, requestPublicInitiative, wordsLanguage, workCredits, workDates, workSpan, workWords,
  type AboutPart, type InitiativeLookup,
} from "./public-initiative.ts";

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
  // A page keeps its actions beside its text, in the body; a sheet keeps them in its footer.
  const page = presentation === "page";
  const footer = card && path ? (
    <ShareMenu
      share={initiativeShare({ name: card.name, path })}
      primary={!page ? (
        // The same address: pressed here it opens the page in place, and in a new tab it is the page as well.
        <ButtonLink href={path} variant="primary" onPress={openInFull}><span data-label="">View Full Details</span></ButtonLink>
      ) : primary ? (
        <ButtonLink href={primary.url} variant="primary"><Icon name="globe" /><span data-label="">{primary.label}</span></ButtonLink>
      ) : null}
      before={<InitiativeShortlistButton project={card} place="button" onChange={change => setShortlistFull(change === "full")} />}
      note={shortlistFull ? SHORTLIST_FULL : ""}
    />
  ) : null;
  return (
    <DetailSheet
      title={title}
      state={sheet}
      presentation={presentation}
      wide={loaded.status === "found" || loaded.status === "loading"}
      footer={page && card ? null : footer}
    >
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
        <ProjectBody card={loaded.card} detail={detail} retry={retry} links={links} presentation={presentation} actions={footer} />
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

/**
 * A fresh public answer supplies both the cards on screen and the evidence compared with them. The description leads,
 * then every need and offer is a card in the open, as a sheet and as a page (DL-162). As a page on a wide screen, the
 * side panel holds the actions and how the initiative aligns with the person's own, beside the rest as it scrolls; on
 * a phone that comes between the description and the needs. A sheet on a wide screen keeps one line of it, as its
 * cards say which needs and offers match. A sheet's one main action opens the page.
 */
function ProjectBody({ card, detail, retry, links, presentation, actions }: {
  card: PublicProjectCard; detail: Detail; retry: () => void; links: readonly PublicInitiativeLink[];
  presentation: Presentation; actions: ReactNode;
}) {
  const comparison = useComparison({ projectUri: card.uri });
  const found = detail.status === "found" ? detail.initiative : null;
  const project = found?.project;
  const { passages, full } = ownWords(project, projectPassages(card));
  const lang = wordsLanguage(project?.languages);
  const works = project?.works ?? [];
  // The facts line says when the work began: the first piece of work that gives a date.
  const span = works.map((work) => workSpan(work)).find(Boolean) ?? null;
  const founded = project?.founded ? foundedYear(project.founded) : null;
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
  const aligned = useMemo(() => alignments(fit, found), [fit, found]);
  const alignedUris = useMemo(() => new Set(aligned.flatMap(({ listing }) => listing ? [listing.uri] : [])), [aligned]);
  // What a card opened. Its sheet has left by the time it says it closed, so nothing of it stays on the page.
  const [opened, setOpened] = useState<AskOpened | null>(null);
  function openListing(kind: "need" | "offer", uri: string) {
    const listing = found?.[kind === "need" ? "needs" : "offers"].find((entry) => entry.uri === uri);
    if (listing) setOpened({ kind, listing, aligned: aligned.filter((item) => item.listing?.uri === uri) });
  }
  function openAligned(key: string) {
    const item = aligned.find((entry) => entry.key === key);
    if (!item) return;
    const kind = item.yourLead === "You offer" ? "need" : "offer";
    if (item.listing) openListing(kind, item.listing.uri);
    else setOpened({ kind, aligned: [item] });
  }
  const page = presentation === "page";
  const who = byline.length > 0 && <p className="rc-card-meta">{byline.join(", ")}</p>;
  const lead = (place || focus.length > 0) && (
    <RecordOverview kind="initiative" value={place || focus[0]!}>
      {moreFocus.length > 0 && (
        <p className="rc-meta"><Icon name="sprout" size="sm" /> {moreFocus.join(", ")}</p>
      )}
    </RecordOverview>
  );
  const description = <RecordDescription passages={passages} full={full.length > 0 && <OwnWords parts={full} />} lang={lang} />;
  const facts = (span || founded) && (
    <div className="rc-record-facts">
      {span && <p><Icon name="clock" size="sm" />{span}</p>}
      {founded && <p><Icon name="people" size="sm" />Group founded in {founded}</p>}
    </div>
  );
  const align = found && (comparison.empty ? (
    <section className="rc-comparison" data-brief={!page || undefined} aria-labelledby="align-start">
      <Align id="align-start" />
      <p className="rc-meta">Describe your initiative to see what you could exchange.</p>
      <div className="rc-action-bar"><DescribeDoor variant="secondary" /></div>
    </section>
  ) : (
    <RecordComparison comparison={comparison} title="How You Align" prompt="Choose one of your initiatives to see what you could exchange."
      brief={!page} fit={aligned.length > 0 && <AlignFit items={aligned} />}>
      {aligned.length > 0 ? <AlignList items={aligned} onOpen={openAligned} /> : (
        <p className="rc-meta">{fit
          ? "No clear fit with this initiative’s public work or listings."
          : `${comparison.choice?.name} has no open needs or offers to compare.`}</p>
      )}
    </RecordComparison>
  ));
  const compared = alignedUris.size > 0;
  const asks = detail.status === "loading" ? (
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
      <RecordAsks kind="need" asks={alignedFirst(found.needs, alignedUris)} aligned={alignedUris} compared={compared}
        onOpen={(uri) => openListing("need", uri)} />
      <RecordAsks kind="offer" asks={alignedFirst(found.offers, alignedUris)} aligned={alignedUris} compared={compared}
        onOpen={(uri) => openListing("offer", uri)} />
    </>
  ) : null;
  // A page leads with the first link as its main action; a sheet, whose main action opens the page, lists them all.
  const shownLinks = page ? links.slice(1) : links;
  const moreLinks = shownLinks.length > 0 && (
    <div className="rc-action-bar">
      {shownLinks.map(link => <Link key={link.url} href={link.url}>{link.label}</Link>)}
    </div>
  );
  const picture = (slot: string) => publicInitiativeImageUrl(card.uri, slot);
  const whoWords = (project?.publisherAbout || founded) && (
    <>
      {project?.publisherAbout?.map((paragraph, index) => <p key={index} className="rc-prose">{paragraph}</p>)}
      <p className="rc-meta">
        {founded && `Founded in ${founded}. `}{project?.publisherAbout && "In their own words, from Certified."}
      </p>
    </>
  );
  const record = (
    <details className="rc-record-details">
      <summary>About this record<span className="rc-meta">Checked <MatchingDate value={project?.checkedAt ?? card.checkedAt} /></span></summary>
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
  );
  const details = opened && <AskDetails opened={opened} link={links[0]} onClose={() => setOpened(null)} />;
  if (page) return (
    <>
      <StepLayout
        wide
        aside={<>{actions}{align}</>}
        more={
          <>
            {asks}
            {(works.length > 0 || project?.banner) && (
              <Part title="The Work">
                {/* The banner arrives with the needs and offers, so it waits below them and moves nothing above. */}
                {project?.banner && <Media wide src={picture("banner")} />}
                {works.map((work, index) => (
                  <Work key={index} work={work} lang={lang} src={work.image && !work.imageRepeats ? picture(work.image) : undefined} titled open />
                ))}
              </Part>
            )}
            {whoWords ? <Part title="Who Shares It">{whoWords}{moreLinks}</Part> : moreLinks}
            {record}
          </>
        }
      >
        {who}
        {lead}
        {description}
        {facts}
      </StepLayout>
      {details}
    </>
  );
  return (
    <>
      {who}
      {lead}
      {description}
      {align}
      {asks}
      {facts}
      {moreLinks}
      {works.map((work, index) => {
        // One piece of work is The work; several are told apart by their own names.
        const label = works.length === 1 ? "The work" : work.title ?? (index ? "More work" : "The work");
        const when = workSpan(work);
        return (
          <details className="rc-record-details" key={index}>
            <summary><span lang={label === work.title ? lang : undefined}>{label}</span>{when && <span className="rc-meta">{when}</span>}</summary>
            <Work work={work} lang={lang} src={work.image && picture(work.image)} titled={label !== work.title} />
          </details>
        );
      })}
      {whoWords && (
        <details className="rc-record-details">
          <summary>Who shares it{founded && <span className="rc-meta">Founded in {founded}</span>}</summary>
          <div className="rc-stack">{whoWords}</div>
        </details>
      )}
      {record}
      {details}
    </>
  );
}

/** The alignment section's heading, where there is nothing to compare yet. */
function Align({ id }: { id: string }) {
  const Heading = useSectionTag();
  return <Heading className="rc-heading" data-size="section" id={id}>How You Align</Heading>;
}

/**
 * One piece of work in the project's own words: its picture, name, summary and long description, then what
 * Weave adds as small print: when it ran, who contributed and the rights it names. On a page (`open`) the long
 * description reads in full; in a sheet's row it waits under Read more.
 */
function Work({ work, lang, src, titled, open }: {
  work: PublicInitiativeWork; lang: string | undefined; src: string | undefined; titled: boolean; open?: boolean;
}) {
  // On a page the work sits under The Work's own heading; in a sheet its row is no heading, so it starts a level up.
  const above = open ? 1 : 0;
  const Title = useSectionTag(above);
  const named = titled && !!work.title;
  const depth = named ? above + 1 : above;
  const { passages, full } = workWords(work);
  const dates = workDates(work);
  return (
    <div className="rc-stack">
      {named && <Title className="rc-card-title" lang={lang}>{work.title}</Title>}
      {src && <Media wide src={src} />}
      {open ? (passages.length > 0 || full.length > 0) && (
        <div className="rc-prose" lang={lang}>
          {full.length > 0 ? <OwnWords parts={full} depth={depth} /> : passages.map((text, index) => <p key={index}>{text}</p>)}
        </div>
      ) : <RecordDescription passages={passages} full={full.length > 0 && <OwnWords parts={full} depth={depth} />} lang={lang} />}
      {dates && <p className="rc-meta">{dates}</p>}
      {workCredits(work).map((line) => <p key={line} className="rc-meta">{line}</p>)}
    </div>
  );
}

/** One named part of the page, under a section heading. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rc-stack">
      <Heading level={2} size="section">{title}</Heading>
      {children}
    </section>
  );
}

/** The initiative's whole text as its record lays it out, under Read more or open on its page (DL-159, DL-160). Plain text: nothing in it is markup. */
function OwnWords({ parts, depth = 0 }: { parts: readonly AboutPart[]; depth?: number }) {
  const Heading = useSectionTag(depth);
  return parts.map((part, index) =>
    part.kind === "heading" ? <Heading key={index}>{part.text}</Heading>
      : part.kind === "list" ? <ul key={index}>{part.items.map((item, at) => <li key={at}>{item}</li>)}</ul>
        : <p key={index}>{part.text}</p>);
}
