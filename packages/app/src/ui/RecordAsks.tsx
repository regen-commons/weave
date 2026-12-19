import { useId } from "react";
import { CAPITALS, kindsOnOneLine } from "../capitals.ts";
import { askWords } from "../intake/ask-words.ts";
import { Icon } from "./Icon.tsx";
import { useSectionTag } from "./section-level.ts";
import { useSwipeRow } from "./use-swipe-row.ts";

export interface RecordAsk {
  readonly uri: string;
  readonly title: string;
  readonly description: string | null;
  readonly capitalForms: readonly string[];
}

/**
 * A public initiative's needs or offers (DL-162): one card size for all of them, with room for the words a title
 * can hold, so a list lines up whatever each one says. Two or more to a row, or one row that swipes on a phone.
 * The whole card opens its details. `compared` keeps room on every card for the line a matching one carries.
 */
export function RecordAsks({ kind, asks, aligned, compared, onOpen }: {
  kind: "need" | "offer";
  asks: readonly RecordAsk[];
  /** The addresses of the ones that match something of the person's. */
  aligned: ReadonlySet<string>;
  compared: boolean;
  onOpen(uri: string): void;
}) {
  const id = useId();
  const Heading = useSectionTag(), CardHeading = useSectionTag(1);
  const row = useSwipeRow(asks.length);
  if (!asks.length) return null;
  return (
    <section className="rc-card-list" aria-labelledby={id}>
      <Heading className="rc-heading" data-size="section" id={id}>
        {kind === "need" ? "What They Need" : "What They Can Offer"} <span className="rc-ask-count">{asks.length}</span>
      </Heading>
      <ul {...row} className="rc-ask-list" data-layout="record" data-compared={compared || undefined} aria-labelledby={id}>
        {asks.map((ask) => ({ ...ask, kinds: kindsOnOneLine(CAPITALS.filter(({ key }) => ask.capitalForms.includes(key))) })).map((ask) => (
          <li key={ask.uri}>
            <article className="rc-card rc-ask-card">
              <CardHeading className="rc-card-title">
                <button type="button" aria-haspopup="dialog" onClick={() => onOpen(ask.uri)}>
                  <span className="rc-ask-words">{askWords(ask.title, ask.description).text}</span>
                </button>
              </CardHeading>
              {compared && (
                <p className="rc-ask-fits">
                  {aligned.has(ask.uri) && <><Icon name="connection" size="sm" /> {kind === "need" ? "You offer this" : "You need this"}</>}
                </p>
              )}
              <ul className="rc-tag-list" aria-label="Kinds of support">
                {ask.kinds.shown.map(({ capital, named }) => (
                  <li key={capital.key}>
                    <span className="rc-tag" data-capital={capital.key}>
                      <span className="rc-tile" aria-hidden="true">{capital.glyph}</span>
                      {named ? capital.title : <span className="rc-visually-hidden">{capital.title}</span>}
                    </span>
                  </li>
                ))}
                {ask.kinds.rest.length > 0 && (
                  <li className="rc-meta">
                    <span aria-hidden="true">+{ask.kinds.rest.length}</span>
                    <span className="rc-visually-hidden">{ask.kinds.rest.map(({ title }) => title).join(", ")}</span>
                  </li>
                )}
              </ul>
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
