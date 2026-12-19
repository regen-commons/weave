import { recordIntro } from "@weave/api/record-first-view";
import type { ReactNode } from "react";

/** Lead fact and supporting lines, with section artwork that never stands for a project's photo. */
export function RecordOverview({ kind, label, value, children }: {
  kind: "funding" | "initiative";
  label?: string;
  value: string;
  children?: ReactNode;
}) {
  return (
    <div className="rc-record-overview" data-kind={kind} data-long={value.length > 24 || undefined}>
      <div>
        {label && <p className="rc-meta">{label}</p>}
        <p className="rc-record-value">{value}</p>
        {children}
      </div>
      <svg aria-hidden="true" viewBox={kind === "funding" ? "0 0 300 140" : "0 0 216 126"}>
        <use href={`${import.meta.env.BASE_URL}brand/records.svg#${kind}`} />
      </svg>
    </div>
  );
}

/**
 * Keep the opening passage visible and the complete source within reach. `full` is the whole text laid out with
 * its own headings and lists (DL-159): Read more shows it in place of the opening, which it already holds.
 */
export function RecordDescription({ passages, full, lang }: {
  passages: readonly string[]; full?: ReactNode; lang?: string | undefined;
}) {
  const [first, ...rest] = passages.filter(text => text.trim());
  if (!first) return null;
  const intro = recordIntro(first);
  if (full) return (
    <div className="rc-record-description" data-truncated lang={lang}>
      <p className="rc-prose">{intro}</p>
      <details>
        <summary lang="en"><span>Read more</span><span>Show less</span></summary>
        <div className="rc-prose">{full}</div>
      </details>
    </div>
  );
  if (intro === first && !rest.length) return <p className="rc-prose" lang={lang}>{first}</p>;
  return (
    <div className="rc-record-description" data-truncated={intro !== first || undefined} lang={lang}>
      <p className="rc-prose">{intro}</p>
      <details>
        <summary lang={lang && "en"}><span>Read more</span><span>Show less</span></summary>
        {intro !== first && <p className="rc-prose">{first}</p>}
        {rest.map((text, index) => <p key={index} className="rc-prose">{text}</p>)}
      </details>
    </div>
  );
}
