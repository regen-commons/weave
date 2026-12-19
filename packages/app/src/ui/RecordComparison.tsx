import { useId, type ReactNode } from "react";
import type { Comparison } from "../initiative/use-comparison.ts";
import { NO_INITIATIVE } from "../funding/subject.ts";
import { LinesSkeleton } from "./CardSkeleton.tsx";
import { RadioMenu } from "./RadioMenu.tsx";
import { useSectionTag } from "./section-level.ts";

/**
 * How a record compares with one of the person's initiatives. The menu that picks it is the app's own, as Change
 * Initiative on Funding is (DL-100, DL-162). The choice is for the open record only, as a sheet or as a page.
 */
export function RecordComparison({ comparison, title, prompt, fit, brief, children }: {
  comparison: Comparison;
  /** What the section says, such as How You Align. */
  title: string;
  /** What choosing an initiative would show, where none is chosen. */
  prompt: string;
  /** How well the two fit, on the line that names the one compared with. */
  fit?: ReactNode;
  /** In a sheet on a wide screen, one line alone: the cards below say what matches, and the page shows the rest (DL-162). */
  brief?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const Heading = useSectionTag();
  const { options, value, choice, choose, loading, problem } = comparison;
  if (!options.length && !problem) return loading ? <LinesSkeleton label="Opening your initiatives" lines={2} /> : null;
  return (
    <section className="rc-comparison" data-brief={brief || undefined} aria-labelledby={id}>
      <div className="rc-comparison-head">
        <Heading className="rc-heading" data-size="section" id={id}>{title}</Heading>
        {options.length > 0 && (
          <RadioMenu
            label={choice ? "Change Initiative" : "Choose Initiative"}
            legend="Compare with"
            size="sm"
            align="end"
            options={[
              ...options.map((option) => ({
                value: option.id, label: `${option.name}${option.workspaceId ? " (team)" : option.project ? " (Certified)" : ""}`,
              })),
              { value: NO_INITIATIVE, label: "No initiative" },
            ]}
            value={value || undefined}
            onChange={choose}
          />
        )}
      </div>
      <div aria-live="polite" className="rc-stack" key={value}>
        {choice && !problem && (
          <div className="rc-comparison-line">{fit}<p className="rc-meta">Compared with <strong>{choice.name}</strong></p></div>
        )}
        {problem ? <p className="rc-meta">{problem}</p> :
          loading ? <LinesSkeleton label="Opening initiative" lines={2} /> :
            choice ? children : <p className="rc-meta">{prompt}</p>}
      </div>
    </section>
  );
}
