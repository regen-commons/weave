import type { PublicInitiativeLink, PublicSupportListing } from "@weave/api/public-initiative-contract";
import { CAPITALS } from "../capitals.ts";
import { askWords } from "../intake/ask-words.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Fit } from "../ui/Fit.tsx";
import { Icon } from "../ui/Icon.tsx";
import { useSectionTag } from "../ui/section-level.ts";
import { useSwipeRow } from "../ui/use-swipe-row.ts";
import type { Alignment } from "./alignment.ts";
import { MatchDetails, PartialFitDetails } from "./FitDetails.tsx";
import { FIT_BASIS, strongestFit } from "./groups.ts";
import { publicAsk } from "./public-initiative.ts";

/**
 * How two initiatives align (DL-162): their side and the person's as two halves of one card, joined where they meet,
 * so each exchange reads at a glance, down the side panel of a page. A card opens why it fits and what is not known
 * yet. Where there is no side panel, an exchange whose need or offer has a card (`data-listed`) is left to that card,
 * which opens the same details. One that rests on the project's own words has none, so it still shows.
 */
export function AlignList({ items, onOpen }: { items: readonly Alignment[]; onOpen(key: string): void }) {
  const CardHeading = useSectionTag(1);
  const row = useSwipeRow(items.length);
  return (
    <ul {...row} className="rc-align-list" aria-label="What you could exchange">
      {items.map((item) => (
        <li key={item.key} data-listed={!!item.listing || undefined}>
          <article className="rc-card rc-align-card">
            <CardHeading className="rc-card-title">
              <button type="button" aria-haspopup="dialog" onClick={() => onOpen(item.key)}>
                <span className="rc-align-lead">{item.theirLead}</span>
                <span className="rc-visually-hidden">: </span>
                <span className="rc-ask-words">{item.theirs}</span>
              </button>
            </CardHeading>
            <p className="rc-align-yours">
              <span className="rc-align-join"><Icon name="connection" size="sm" /></span>
              <span className="rc-align-lead">{item.yourLead}</span>
              <span className="rc-visually-hidden">: </span>
              <strong className="rc-ask-words">{item.yours}</strong>
            </p>
          </article>
        </li>
      ))}
    </ul>
  );
}

/** How well the two fit as a whole: as well as their strongest exchange. */
export function AlignFit({ items }: { items: readonly Alignment[] }) {
  const partial = items.every(({ match }) => match.partial);
  const strength = strongestFit(items.map((item) => item.strength));
  return (
    <Fit level={strength} explanation={partial ? "Public evidence covers part of the need." : FIT_BASIS[strength]}
      label={partial ? "Partial fit" : undefined} />
  );
}

/** What a card opened: one of their needs or offers, or a possible fit that rests on their own words. */
export type AskOpened = { readonly kind: "need" | "offer"; readonly listing?: PublicSupportListing; readonly aligned: readonly Alignment[] };

/**
 * One need or offer in full, over the initiative it belongs to (DL-162): all of its words, how it aligns, what each
 * kind of support means and when it was listed. Its one action is the publisher's own link, since Weave makes no
 * introductions.
 */
export function AskDetails({ opened, link, onClose }: {
  opened: AskOpened; link?: PublicInitiativeLink | undefined; onClose(): void;
}) {
  const { kind, listing, aligned } = opened;
  const words = listing && askWords(listing.title, listing.description);
  const kinds = CAPITALS.filter(({ key }) => listing?.capitalForms.includes(key));
  return (
    <Dialog presentation="information" open onClose={onClose}
      title={!listing ? "Why This Could Fit" : kind === "need" ? "What They Need" : "What They Can Offer"}
      footer={link && (
        <div className="rc-action-bar">
          <ButtonLink href={link.url} variant="primary"><Icon name="globe" />{link.label}</ButtonLink>
        </div>
      )}>
      {words ? (
        <>
          <p className="rc-prose">{words.text}</p>
          {words.more && <p className="rc-prose">{words.more}</p>}
        </>
      ) : aligned[0] && <blockquote className="rc-prose">{aligned[0].theirs}</blockquote>}
      {aligned.length > 0 && (
        <section className="rc-comparison" aria-labelledby="ask-aligns">
          <h3 className="rc-heading" data-size="section" id="ask-aligns">How You Align</h3>
          {aligned.map((item) => (
            <div className="rc-stack" key={item.key}>
              <p className="rc-align-mine">
                <span className="rc-align-join"><Icon name="connection" size="sm" /></span>
                <span><span className="rc-align-lead">{item.yourLead}</span><strong>{item.yours}</strong></span>
              </p>
              <p><Fit level={item.strength} explanation={FIT_BASIS[item.strength]} label={item.match.partial ? "Partial fit" : undefined} /></p>
              {item.match.partial && <PartialFitDetails partial={item.match.partial} />}
              <MatchDetails match={item.match} />
            </div>
          ))}
          <p className="rc-meta">Weave compared these on this device.</p>
        </section>
      )}
      {kinds.length > 0 && (
        <section className="rc-card-list" aria-labelledby="ask-kinds">
          <h3 className="rc-heading" data-size="section" id="ask-kinds">Kinds Of Support</h3>
          <ul className="rc-kind-list">
            {kinds.map((capital) => (
              <li key={capital.key}>
                <span className="rc-tag" data-capital={capital.key}>
                  <span className="rc-tile" aria-hidden="true">{capital.glyph}</span>
                  {capital.title}
                </span>
                <span className="rc-meta">{capital.label}. {capital.description}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* A match already says when the listing it rests on was published. */}
      {listing && !aligned.length && <p className="rc-meta">{publicAsk(listing).terms}</p>}
    </Dialog>
  );
}
