import { lazy, Suspense, useRef } from "react";
import { pathTo } from "../routes.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { StatusLine } from "../ui/StatusLine.tsx";
import { useFundShortlist, useInitiativeShortlist } from "./use-shortlist.ts";

function shortlistSummary(funds: number, initiatives: number): string | null {
  if (!funds && !initiatives) return null;
  const parts = [
    funds ? `${funds} ${funds === 1 ? "fund" : "funds"}` : "",
    initiatives ? `${initiatives} ${initiatives === 1 ? "initiative" : "initiatives"}` : "",
  ].filter(Boolean);
  return `Shortlist: ${parts.join(", ")}.`;
}

const LazyShortlistPanel = lazy(() =>
  import("./ShortlistPanel.tsx").then((module) => ({ default: module.ShortlistPanel })),
);

/**
 * The shortlist in one line, with the way to it, for where the rail is not drawn: under Your
 * Initiatives' heading on a phone (`until="wide"`), or at every width where the page has no rail.
 * Nothing at all while the shortlist is empty.
 */
export function ShortlistLine({ until }: { until?: "wide" }) {
  const funds = useFundShortlist();
  const initiatives = useInitiativeShortlist();
  const summary = shortlistSummary(funds.items.length, initiatives.items.length);
  if (!summary) return null;
  return (
    <StatusLine
      until={until}
      actions={<ButtonLink href={pathTo("shortlist")} variant="secondary" size="sm">Open Shortlist</ButtonLink>}
    >
      {summary}
    </StatusLine>
  );
}

/**
 * The shortlist for the side panel beside Your Initiatives, or nothing at all while it is empty, so
 * the panel stays empty and the page keeps its whole width (DL-153). Once shown on a visit it stays,
 * so taking the last record off does not pull the page out from under the person.
 */
export function ShortlistRail() {
  const funds = useFundShortlist();
  const initiatives = useInitiativeShortlist();
  const shown = useRef(false);
  if (funds.items.length || initiatives.items.length) shown.current = true;
  return shown.current ? (
    <Suspense fallback={null}>
      <LazyShortlistPanel place="rail" />
    </Suspense>
  ) : null;
}
