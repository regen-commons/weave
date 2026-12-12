import type { FundCatalog } from "./agent-tools.ts";

// The fund catalog files the app ships, shared by the MCP tools and the weekly update (D50).

let catalog: Promise<FundCatalog> | undefined;
/** The catalog file the app ships, read once per function instance on the first fund call. */
export function fundCatalog(): Promise<FundCatalog> {
  const current = catalog ??= import("../../../dist/data/funders.json", { with: { type: "json" } })
    .then((module) => module.default as FundCatalog);
  // A failed read is tried again by a later call instead of being kept.
  current.catch(() => { if (catalog === current) catalog = undefined; });
  return current;
}

let screening: Promise<{ rules: unknown; conditions: unknown }> | undefined;
/** The catalog's eligibility rules and program conditions, read once on the first call that ranks funds. */
export function fundScreening(): Promise<{ rules: unknown; conditions: unknown }> {
  const current = screening ??= Promise.all([
    import("../../../dist/data/eligibility-rules.json", { with: { type: "json" } }),
    // The rubric still ranks without conditions, and says screening was unavailable.
    import("../../../dist/data/program-conditions.json", { with: { type: "json" } }).catch(() => ({ default: null })),
  ]).then(([rules, conditions]) => ({ rules: rules.default as unknown, conditions: conditions.default as unknown }));
  current.catch(() => { if (screening === current) screening = undefined; });
  return current;
}
