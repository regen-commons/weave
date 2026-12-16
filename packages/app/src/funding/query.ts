/** The filters as an address carries them: one value each, or one entry per chosen value. */
export const FUNDING_QUERY = {
  one: ["q", "closing", "group", "sort"],
  many: ["access", "region", "theme", "kind"],
} as const;

/**
 * The address's mark for browsing funding with no initiative compared, so a person who chose it
 * keeps it on the way to a fund and back. It is not a filter: Clear Filters leaves it alone.
 */
export const BROWSING = { key: "initiative", value: "none" } as const;
export const readBrowsing = (search: string) => new URLSearchParams(search).get(BROWSING.key) === BROWSING.value;
export const FUNDING_WORKSPACE = "workspace";
export const readFundingWorkspace = (search: string) => new URLSearchParams(search).get(FUNDING_WORKSPACE);

export function workspaceFundingSearch(workspaceId: string): string {
  return new URLSearchParams({ [FUNDING_WORKSPACE]: workspaceId }).toString();
}
export function writeBrowsing(browsing: boolean, params: URLSearchParams): void {
  if (browsing) params.set(BROWSING.key, BROWSING.value);
  else params.delete(BROWSING.key);
}

export function fundingSearch(search: string): URLSearchParams {
  const source = new URLSearchParams(search),
    result = new URLSearchParams();
  for (const key of FUNDING_QUERY.one) {
    const value = source.get(key);
    if (value) result.set(key, value);
  }
  for (const key of FUNDING_QUERY.many) for (const value of source.getAll(key)) if (value) result.append(key, value);
  const workspace = source.get(FUNDING_WORKSPACE);
  if (workspace !== null) result.set(FUNDING_WORKSPACE, workspace);
  if (readBrowsing(search)) result.set(BROWSING.key, BROWSING.value);
  return result;
}

export function fundingBackHref(search: string): string {
  const query = fundingSearch(search).toString();
  return `/funding${query ? `?${query}` : ""}`;
}

export function legacyFundingHref(search: string): string | null {
  const params = new URLSearchParams(search),
    fund = params.get("fund"),
    program = params.get("program");
  const valid = (value: string) => /^[a-zA-Z0-9_-]+$/u.test(value);
  if (!fund || !valid(fund) || (program !== null && !valid(program))) return null;
  return `/funding/${fund}${program ? `?program=${encodeURIComponent(program)}` : ""}`;
}
