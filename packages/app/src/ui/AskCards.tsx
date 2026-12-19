import { CAPITALS } from "../capitals.ts";
import { askWords } from "../intake/ask-words.ts";
import type { SectionTag } from "./section-level.ts";
import { Tag } from "./Tag.tsx";
import { useSwipeRow } from "./use-swipe-row.ts";

/** One read-only need or offer as a card shows it. */
export interface AskCardItem {
  readonly key: string;
  /** The words as they are stored: a title, and a description where they are longer or say more. */
  readonly title: string;
  readonly description?: string | null | undefined;
  /** One line of terms, such as where and on what terms, or when it was listed. */
  readonly terms?: string | undefined;
  readonly capitals: readonly string[];
}

/**
 * Read-only needs or offers as the Ask list's paired layout draws them (DL-150): two to a row in a wide
 * column, the title and words first and the kinds of support at the foot, in room for two rows of tags;
 * one row that swipes sideways in a narrow one, which bounces at either end (DL-128). A row that scrolls
 * takes the keyboard's focus, so it can be moved along without a pointer.
 */
export function AskCards({ kind, items, label, Heading }: {
  kind: "need" | "offer";
  items: readonly AskCardItem[];
  /** The list's name for assistive technology, such as "What they need". */
  label: string;
  Heading: SectionTag;
}) {
  const row = useSwipeRow(items.length);
  return (
    <ul {...row} className="rc-ask-list" data-layout="pair" aria-label={label}>
      {items.map((item) => ({ ...item, words: askWords(item.title, item.description) })).map((item) => (
        <li key={item.key}>
          <article className="rc-card rc-ask-card" data-kind={kind}>
            <Heading className="rc-ask-title">{item.words.text}</Heading>
            {item.words.more && <p>{item.words.more}</p>}
            {item.terms && <p className="rc-ask-terms">{item.terms}</p>}
            <div className="rc-ask-foot">
              {item.capitals.length ? (
                <ul className="rc-tag-list" aria-label="Kinds of support">
                  {CAPITALS.filter((capital) => item.capitals.includes(capital.key)).map((capital) => (
                    <li key={capital.key}>
                      <Tag capital={capital} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rc-meta">No kind of support yet</p>
              )}
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
