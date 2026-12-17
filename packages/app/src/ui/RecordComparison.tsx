import { useId, type ReactNode } from "react";
import type { Comparison } from "../initiative/use-comparison.ts";
import { NO_INITIATIVE } from "../funding/subject.ts";
import { LinesSkeleton } from "./CardSkeleton.tsx";

/** The selection is scoped to the open record, including when it was opened as a page. */
export function RecordComparison({ comparison, children }: { comparison: Comparison; children: ReactNode }) {
  const id = useId();
  const { options, value, choose, loading, problem } = comparison;
  if (!options.length && !problem) return loading ? <LinesSkeleton label="Opening your initiatives" lines={2} /> : null;
  return (
    <section className="rc-comparison" aria-label="Compare initiatives">
      {options.length > 0 && (
        <div className="rc-comparison-picker">
          <div>
            <label htmlFor={id}>Compare with</label>
            <span className="rc-meta" id={`${id}-hint`}>This card only</span>
          </div>
          <select id={id} className="rc-input" aria-describedby={`${id}-hint`} value={value}
            onChange={event => choose(event.target.value)}>
            {!value && <option value="" disabled>Choose an initiative</option>}
            {options.map(option => (
              <option key={option.id} value={option.id}>
                {option.name}{option.workspaceId ? " (team)" : option.project ? " (Certified)" : ""}
              </option>
            ))}
            <option value={NO_INITIATIVE}>No initiative</option>
          </select>
        </div>
      )}
      {(problem || loading || comparison.choice) && (
        <div aria-live="polite" className="rc-stack" key={value}>
          {problem ? <p className="rc-meta">{problem}</p> :
            loading ? <LinesSkeleton label="Opening initiative" lines={2} /> : children}
        </div>
      )}
    </section>
  );
}
