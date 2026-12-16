import { projectSlug } from "@weave/api/public-projects-contract";
import type { Entry } from "../funding/contracts.ts";
import type { ShortlistEntry, ShortlistKind } from "./store.ts";

/** A shortlisted fund: a catalog entry, named as it was when marked. */
export interface FundItem extends ShortlistEntry {
  readonly funder: string;
}

/**
 * A shortlisted initiative: a public project's address, its name and who shared it. Never its own words:
 * those are read fresh from the public list, so a project its publisher withdrew is not kept here.
 */
export interface InitiativeItem extends ShortlistEntry {
  readonly publisher: string;
}

const ENTRY_ID = /^[a-zA-Z0-9_-]+(?:::[a-zA-Z0-9_-]+)?$/u;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}
function isIsoDatetime(value: unknown): value is string {
  return typeof value === "string" && ISO_DATETIME.test(value) && Number.isFinite(Date.parse(value));
}
function recordOfKeys(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const found = Object.keys(record);
  if (found.length !== keys.length || !keys.every((key) => Object.hasOwn(record, key))) return null;
  return record;
}

export const FUND_SHORTLIST: ShortlistKind<FundItem> = {
  key: "weave-funding-shortlist",
  parse: (value) => {
    const record = recordOfKeys(value, ["id", "name", "funder", "addedAt"]);
    if (!record) return null;
    const { id, name, funder, addedAt } = record;
    if (!isText(id, 300) || !ENTRY_ID.test(id)) return null;
    if (!isText(name, 400) || !isText(funder, 400) || !isIsoDatetime(addedAt)) return null;
    return { id, name, funder, addedAt };
  },
};

export const INITIATIVE_SHORTLIST: ShortlistKind<InitiativeItem> = {
  key: "weave-initiative-shortlist",
  parse: (value) => {
    const record = recordOfKeys(value, ["id", "name", "publisher", "addedAt"]);
    if (!record) return null;
    const { id, name, publisher, addedAt } = record;
    if (!isText(id, 400) || projectSlug(id) === null) return null;
    if (!isText(name, 400) || !isText(publisher, 400) || !isIsoDatetime(addedAt)) return null;
    return { id, name, publisher, addedAt };
  },
};

/** What a catalog entry is called on the shortlist and in an export. */
export function fundItemOf(entry: Entry, now = new Date()): FundItem {
  return {
    id: entry.id,
    name: entry.program?.name ?? entry.fund.displayName,
    funder: entry.fund.displayName,
    addedAt: now.toISOString(),
  };
}

/** A public project as the shortlist keeps it. Null for one without a Weave address. */
export function initiativeItemOf(
  project: { readonly uri: string; readonly name: string; readonly publisher?: string },
  now = new Date(),
): InitiativeItem | null {
  if (projectSlug(project.uri) === null) return null;
  return { id: project.uri, name: project.name, publisher: project.publisher ?? "", addedAt: now.toISOString() };
}
