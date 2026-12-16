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

/** Keep the opening passage visible and the complete source within reach. */
export function RecordDescription({ passages }: { passages: readonly string[] }) {
  const [first, ...rest] = passages.filter(text => text.trim());
  if (!first) return null;
  const split = first.length > 220 ? first.lastIndexOf(" ", 220) : -1;
  if (split < 1 && !rest.length) return <p className="rc-prose">{first}</p>;
  return (
    <div className="rc-record-description" data-truncated={split > 0 || undefined}>
      <p className="rc-prose">{split > 0 ? first.slice(0, split) + "…" : first}</p>
      <details>
        <summary><span>Read more</span><span>Show less</span></summary>
        {split > 0 && <p className="rc-prose">{first}</p>}
        {rest.map((text, index) => <p key={index} className="rc-prose">{text}</p>)}
      </details>
    </div>
  );
}
