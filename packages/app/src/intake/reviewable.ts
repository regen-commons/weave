import type { AskItem, AskStep } from "./contracts.ts";

/** Suggestions from a linked Certified project's page carry this prefix in their source key. */
export const PROJECT_PAGE_SOURCE = "project:";

/** An entry suggested from a linked project's public description, not from the person's words. */
export const fromProjectPage = (item: Pick<AskItem, "sourceKey">): boolean =>
  item.sourceKey?.startsWith(PROJECT_PAGE_SOURCE) ?? false;

/** The source every suggestion from one project shares: the prefix and a short, stable key for its address. */
export function projectSource(uri: string): string {
  let hash = 0x811c9dc5;
  for (const char of uri) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
  return `${PROJECT_PAGE_SOURCE}${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Why a needs or offers step cannot be marked reviewed yet, or null when it can. Shared between
 * `reviewStep` and read-only status checks so reading routes never pull the Zod schema bundle.
 */
export function reviewBlocker(step: AskStep): string | null {
  if (step.editor || Object.keys(step.answerEdits).length || step.composer.trim() || step.pendingLink.trim())
    return "Keep or cancel unfinished changes before continuing.";
  if (step.items.some((item) => item.decision === "pencil" && !fromProjectPage(item)))
    return "Keep, change or remove every card in pencil.";
  const hasSource = step.turns.length || step.attachments.length;
  if (step.mode === "conversation" && hasSource && step.builtVersion !== step.inputVersion)
    return "Your words changed. Make cards again before continuing.";
  return null;
}

export const stepReviewable = (step: AskStep): boolean => reviewBlocker(step) === null;
