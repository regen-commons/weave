import { createAgentTools } from "./agent-tools.ts";
import { fundCatalog, fundScreening } from "./fund-catalog-files.ts";
import { rankListingShortlist } from "./matching-provider.ts";
import type { PulseFund, PulsePartner, PulsePayload } from "./pulse-email.ts";

/**
 * Composes one subscription's weekly update from public data only (D50): new partners for the project's
 * published listings, from the same listing search as Partners For You, and funding closing within 21 days
 * whose topics the listings share, from the funder catalog. Nothing here reads an address or a private field.
 */
export interface PulseInputs {
  workspaceId: string;
  listings: { kind: "need" | "offer"; entryId: string; title: string }[];
  /** What `listing_shortlist` answers for the project, read the way listing search reads it. */
  shortlist: unknown;
}

/** Ranked funding for the listings' public words, as find_funds_for_initiative answers it. */
export type FindPulseFunds = (description: string, themes: string[]) => Promise<{
  fund: string; program: string | null; deadline: string | null; weaveUrl: string;
}[]>;

const MAX_PARTNERS = 3;
const MAX_FUNDS = 5;
const CLOSING_DAYS = 21;

const day = (date: Date) => date.toISOString().slice(0, 10);
const textOf = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : "";

/** The listings' own public words: their titles, descriptions and types of work. */
function listingWords(shortlist: unknown) {
  const groups = shortlist !== null && typeof shortlist === "object" && Array.isArray((shortlist as { groups?: unknown }).groups)
    ? (shortlist as { groups: unknown[] }).groups : [];
  const description: string[] = [];
  const themes = new Set<string>();
  for (const group of groups.slice(0, 10)) {
    const listing = group !== null && typeof group === "object" ? (group as { listing?: unknown }).listing : undefined;
    const record = listing !== null && typeof listing === "object" ? (listing as { record?: unknown }).record : undefined;
    if (record === null || typeof record !== "object") continue;
    const r = record as Record<string, unknown>;
    description.push([textOf(r.title, 140), textOf(r.description, 600)].filter(Boolean).join(". "));
    if (Array.isArray(r.lenses)) for (const lens of r.lenses) if (typeof lens === "string") themes.add(lens);
  }
  return { description: description.join("\n").slice(0, 4000), themes: [...themes].slice(0, 10) };
}

export async function composePulse({ inputs, previousPartners, findFunds, origin, now }: {
  inputs: PulseInputs;
  /** The direct fits the last update knew of, so only new ones are named. */
  previousPartners: readonly string[];
  findFunds: FindPulseFunds;
  origin: string;
  now: Date;
}): Promise<{ payload: PulsePayload | null; fundsUnavailable: boolean }> {
  const search = rankListingShortlist(inputs.workspaceId, inputs.shortlist);
  const seen = new Set(previousPartners);
  const direct = new Map<string, (typeof search.results)[number]>();
  for (const result of search.results) {
    if (result.evidence.type === "listing" && !direct.has(result.candidateId)) direct.set(result.candidateId, result);
  }
  const titles = new Map(inputs.listings.map(listing => [`${listing.kind}:${listing.entryId}`, listing.title]));
  const partners: PulsePartner[] = [...direct.values()].filter(result => !seen.has(result.candidateId)).slice(0, MAX_PARTNERS)
    .map(result => ({
      listingTitle: titles.get(`${result.query.kind}:${result.query.entryId}`) ?? "",
      partnerName: result.counterpart.name,
      title: result.evidence.type === "listing" ? result.evidence.title.slice(0, 140) : "",
      kind: result.query.kind === "need" ? "offer" : "need",
      terms: result.reasons.flatMap(reason => reason.type === "shared_terms" ? reason.terms : []).slice(0, 5),
      url: `${origin}/initiatives?${new URLSearchParams({ q: result.counterpart.name.slice(0, 100) })}`,
    }));

  let funds: PulseFund[] = [];
  let fundsUnavailable = false;
  const words = listingWords(inputs.shortlist);
  if (words.description) {
    const today = day(now);
    const last = day(new Date(now.getTime() + CLOSING_DAYS * 86_400_000));
    try {
      funds = (await findFunds(words.description, words.themes))
        .filter(fund => fund.deadline !== null && /^\d{4}-\d{2}-\d{2}$/u.test(fund.deadline) && fund.deadline >= today && fund.deadline <= last)
        .slice(0, MAX_FUNDS)
        .map(fund => ({ name: fund.program ? `${fund.fund}: ${fund.program}` : fund.fund, deadline: fund.deadline!, url: fund.weaveUrl }));
    } catch {
      // Partners still go out; the run counts the funding it could not read.
      fundsUnavailable = true;
    }
  }
  const partnerKeys = [...direct.keys()].slice(0, 50);
  return { payload: partners.length || funds.length ? { partners, funds, partnerKeys } : null, fundsUnavailable };
}

/** find_funds_for_initiative over the shipped catalog, for the listings' public words. */
export function catalogFunds(origin: string): FindPulseFunds {
  const unavailable = () => Promise.reject(Error("projects_unused"));
  const tools = createAgentTools({ catalog: fundCatalog, screening: fundScreening, publicProjects: unavailable,
    findPublicProject: unavailable, origin });
  return async (description, themes) => {
    const answer = await tools({ name: "find_funds_for_initiative", arguments: { description, themes, workCountries: [],
      benefitCountries: [], applicantBaseCountry: "", registrationCountry: "", applicantType: "unknown", limit: 25 } });
    const programs = Array.isArray(answer.programs) ? answer.programs : [];
    return programs.flatMap(program => {
      if (program === null || typeof program !== "object") return [];
      const p = program as Record<string, unknown>;
      if (typeof p.fund !== "string" || typeof p.weaveUrl !== "string") return [];
      return [{ fund: p.fund, program: typeof p.program === "string" ? p.program : null,
        deadline: typeof p.deadline === "string" ? p.deadline : null, weaveUrl: p.weaveUrl }];
    });
  };
}
