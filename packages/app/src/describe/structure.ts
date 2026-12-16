import { STORED_SAID_LIMIT, type AiRun, type DeviceDraft, type Initiative } from "./contracts.ts";
import { availableBrowser, browserExtract } from "./engines.ts";
import { saidText } from "./fill.ts";
import type { KeywordResult } from "./keywords.ts";

/** What an engine is told besides the words. */
export interface RefineContext {
  /** The keyword card, so an engine that proposes only some fields keeps the rest. */
  readonly base: Initiative;
  /** Called with the number of words just before they leave the device. Engines on the device never call it. */
  sent(words: number): void;
}

/**
 * One way of turning a person's words into a card, beyond the keyword rules every fill starts
 * with: the browser's built-in model, which runs on this device, and cloud fill (`fill-cloud.ts`,
 * D35 as approved on 14 December 2026), which sends the words to the provider its agreement
 * names. A page passes cloud fill in only for a person who agreed to it.
 */
export interface StructureEngine {
  readonly engine: Exclude<AiRun["engine"], "keywords" | "fixture">;
  /** The name the AI ledger records for it. */
  readonly model: string;
  /**
   * Whether the places and the global flag it proposes are checked against the words, as cloud
   * fill's server checks them. Those from an engine that is not are never used.
   */
  readonly statesPlaces?: boolean;
  /** Reads the same words and returns a fuller card, or throws. A failure keeps the keyword card. */
  refine(text: string, signal: AbortSignal, context?: RefineContext): Promise<Initiative>;
}

/** The browser's own model, already on this device. It is never downloaded from here. */
export const browserEngine: StructureEngine = {
  engine: "browser",
  model: "Browser-managed model",
  refine: (text, signal) => browserExtract(text, signal),
};

/** The engines this device can use now, in the order to try them. No engine sends words anywhere. */
export async function deviceEngines(): Promise<StructureEngine[]> {
  return (await availableBrowser()) ? [browserEngine] : [];
}

/**
 * The engines to try, with cloud fill after any on the device, but only when a page passes it.
 * Nothing passes it yet: the agreement notice, its ledger row and its Settings control come first.
 */
export async function structureEngines({ cloud }: { cloud?: StructureEngine } = {}): Promise<StructureEngine[]> {
  return [...(await deviceEngines()), ...(cloud ? [cloud] : [])];
}

export interface StructureAttempt {
  readonly engine: AiRun["engine"];
  readonly model: string;
  readonly status: AiRun["status"];
  readonly latencyMs: number;
  /** How many words left the device in this attempt, whether or not it succeeded. None when absent. */
  readonly cloudWords?: number;
}
/**
 * A fill stopped after some of its words had left the device. It is a cancel like any other, so a
 * page that checks for an `AbortError` treats it as one, and it carries the attempts so far, so
 * the AI ledger can still record the words that left.
 */
export class StructureCancelled extends DOMException {
  readonly attempts: readonly StructureAttempt[];
  constructor(attempts: readonly StructureAttempt[]) {
    super("The fill was stopped after its words were sent.", "AbortError");
    this.attempts = attempts;
  }
}

export interface Structured {
  readonly suggestion: Initiative;
  /** How many words were read, for the AI ledger. Each attempt says how many of them left the device. */
  readonly words: number;
  readonly attempts: readonly StructureAttempt[];
  readonly lastBuild: NonNullable<DeviceDraft["lastBuild"]>;
}

/**
 * Structures the words in the box, and any readable files, into a suggested card. The keyword
 * rules always run first and always give an answer. Each engine after them may improve it; the
 * first that succeeds wins, and one that fails leaves the keyword card in place.
 */
export async function structureWords(
  draft: DeviceDraft,
  signal: AbortSignal,
  {
    keywords,
    engines = [],
    now = () => performance.now(),
  }: {
    /** The keyword rules, which the page runs in a worker so a long text never freezes it. */
    keywords(source: DeviceDraft, signal: AbortSignal): Promise<KeywordResult>;
    /**
     * The engines to try after the keyword rules. A page may pass the question still being asked,
     * so the browser answers it while the keyword rules run; a question that fails tries none.
     */
    engines?: readonly StructureEngine[] | Promise<readonly StructureEngine[]>;
    now?(): number;
  },
): Promise<Structured> {
  // The box is the one source of words. Earlier conversation answers are read as its text, which
  // can be longer than the box takes. Length alone never stops a fill: the rules read as much as
  // a draft's words field holds.
  const source: DeviceDraft = { ...draft, composer: saidText(draft).slice(0, STORED_SAID_LIMIT), turns: [], answerEdits: {}, pendingLink: "" };
  const ready = Promise.resolve(engines).catch((): readonly StructureEngine[] => []);
  const started = now();
  const result = await keywords(source, signal);
  signal.throwIfAborted();
  const attempts: StructureAttempt[] = [
    { engine: "keywords", model: "Keyword draft", status: "complete", latencyMs: Math.max(0, Math.round(now() - started)) },
  ];
  let suggestion = result.suggestion;
  let engine: NonNullable<DeviceDraft["lastBuild"]>["engine"] = "keywords";
  let fallback = false;
  for (const candidate of await ready) {
    const from = now();
    let cloudWords = 0;
    const context: RefineContext = { base: result.suggestion, sent: (words) => void (cloudWords += Math.max(0, Math.floor(words))) };
    const sent = () => (cloudWords ? { cloudWords } : {});
    try {
      const refined = await candidate.refine(result.text, signal, context);
      signal.throwIfAborted();
      // A place is proposed only where the person's words state one, so the keyword rules keep it.
      // An engine whose places are checked against the words adds them where the rules found none.
      const keywordPlaces = result.suggestion.locations.length > 0;
      suggestion = candidate.statesPlaces
        ? {
            ...refined,
            locations: keywordPlaces ? result.suggestion.locations : refined.locations,
            isGlobal: result.suggestion.isGlobal || refined.isGlobal,
          }
        : { ...refined, locations: result.suggestion.locations, isGlobal: result.suggestion.isGlobal };
      engine = candidate.engine;
      fallback = false;
      attempts.push({ engine: candidate.engine, model: candidate.model, status: "complete", latencyMs: Math.max(0, Math.round(now() - from)), ...sent() });
      break;
    } catch (error) {
      // Words that left before a cancel or a failure still left, and the ledger says so.
      if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        if (cloudWords)
          throw new StructureCancelled([
            ...attempts,
            { engine: candidate.engine, model: candidate.model, status: "cancelled", latencyMs: Math.max(0, Math.round(now() - from)), cloudWords },
          ]);
        signal.throwIfAborted();
        throw error;
      }
      fallback = true;
      attempts.push({ engine: candidate.engine, model: candidate.model, status: "failed", latencyMs: Math.max(0, Math.round(now() - from)), ...sent() });
    }
  }
  return {
    suggestion,
    words: result.words,
    attempts,
    lastBuild: { engine, unreadFiles: result.unreadFiles, sourceCharacters: result.text.length, files: result.files, fallback },
  };
}

/** The AI ledger rows for one fill. A row records the words that left the device in its attempt: none, but for cloud fill. */
export function ledgerRows(step: AiRun["step"], attempts: readonly StructureAttempt[], words: number): AiRun[] {
  return attempts.map((attempt) => ({
    id: crypto.randomUUID(),
    step,
    engine: attempt.engine,
    model: attempt.model,
    at: new Date().toISOString(),
    words,
    cloudWords: attempt.cloudWords ?? 0,
    status: attempt.status,
    latencyMs: attempt.latencyMs,
  }));
}
