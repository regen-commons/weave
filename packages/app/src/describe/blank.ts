import type { DerivedKey, DeviceDraft, Initiative } from "./contracts.ts";
import type { AskStep } from "../intake/contracts.ts";
import type { FundingDetails, FundingForm } from "../funding/contracts.ts";

export const DERIVED_LABELS: Record<DerivedKey, string> = {
  stage: "Stage",
  lenses: "Type of work",
  themes: "Themes",
  beneficiaries: "Who it serves",
  languages: "Languages",
};

export const LENS_LABELS = {
  art_culture: "Art and culture",
  research: "Research",
  technology: "Technology",
  place_based: "Place-based",
  learning: "Learning and education",
  funders: "Funders",
} as const;

export const EMPTY_INITIATIVE: Initiative = {
  name: "",
  locations: [],
  isGlobal: false,
  description: "",
  links: [],
  stage: null,
  lenses: [],
  themes: [],
  beneficiaries: [],
  languages: [],
  confidence: 0,
};

/**
 * Schema-free constructors and empty-state checks for device drafts. Kept apart from
 * contracts.ts so the app's start-up shell does not pull Zod schemas into the entry bundle
 * before device storage opens or an edit begins.
 */
export function emptyAskStep(): AskStep {
  return {
    mode: "conversation",
    turns: [],
    composer: "",
    answerEdits: {},
    attachments: [],
    links: [],
    pendingLink: "",
    items: [],
    editor: null,
    inputVersion: 0,
    builtVersion: null,
    reviewedVersion: null,
    heard: 0,
    omitted: 0,
    moneyNudgeSeen: false,
    lastBuild: null,
  };
}

export const emptyFundingForm = (): FundingForm => ({
  workCountries: "",
  benefitCountries: "",
  applicantBaseCountry: "",
  registrationCountry: "",
  applicantType: "unknown",
  fundingInstruments: [],
  goalMin: "",
  goalMax: "",
  currency: "",
  usWorkStates: "",
  usBenefitStates: "",
});

export const emptyFundingDetails = (): FundingDetails => ({
  form: emptyFundingForm(),
  editor: null,
  programAnswers: {},
});

export function newDraft(): DeviceDraft {
  return {
    version: 1,
    id: crypto.randomUUID(),
    revision: 0,
    mark: crypto.randomUUID(),
    inputVersion: 0,
    updatedAt: new Date().toISOString(),
    pendingLink: "",
    answerEdits: {},
    reviewEdits: {},
    composer: "",
    turns: [],
    links: [],
    attachments: [],
    proposal: null,
    proposalVersion: null,
    publicEdits: {},
    derivedEdits: {},
    kept: [],
    removed: [],
    assistant: "keywords",
    assistantPromptDismissed: false,
    lastBuild: null,
    confirmed: null,
    form: null,
    filled: [],
    runs: [],
    mode: "fields",
    needs: emptyAskStep(),
    offers: emptyAskStep(),
    funding: emptyFundingDetails(),
    partnerLeads: [],
    account: { saved: null, pending: null },
  };
}

export function stepHasWords(step: AskStep): boolean {
  return !!(
    step.turns.length ||
    step.composer ||
    step.pendingLink ||
    step.links.length ||
    step.attachments.length ||
    step.items.length ||
    step.editor
  );
}

export function hasDraft(draft: DeviceDraft): boolean {
  return !!(
    stepHasWords(draft.needs) ||
    stepHasWords(draft.offers) ||
    draft.turns.length ||
    draft.composer ||
    draft.pendingLink ||
    draft.links.length ||
    draft.attachments.length ||
    (draft.form && Object.values(draft.form).some((value) => value.trim())) ||
    draft.confirmed
  );
}
