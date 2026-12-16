import catalogUrl from "../../../../dist/data/funders.json?url";
import rulesUrl from "../../../../dist/data/eligibility-rules.json?url";
import conditionsUrl from "../../../../dist/data/program-conditions.json?url";
import { fundingPreviews } from "../home.ts";
import { catalogEntries, findEntry, researchSnapshotDate } from "./entry-fund.ts";
import type { CatalogRequest, CatalogSources, ClosingSoon, EntryResult } from "./catalog-requests.ts";
import type { Bundle, Evaluation } from "./contracts.ts";
import type { Project } from "./engine.ts";

const sources = (): CatalogSources => ({
  catalog: new URL(catalogUrl, location.href).href,
  rules: new URL(rulesUrl, location.href).href,
  conditions: new URL(conditionsUrl, location.href).href,
});

const readCatalog = (input: CatalogSources): Promise<Bundle> =>
  import("./catalog-requests.ts").then((module) => module.readCatalog(input));

const closingSoonOf = (bundle: Bundle, now: Date): ClosingSoon => fundingPreviews(catalogEntries(bundle), now);

function entryFromBundle(bundle: Bundle, fundId: string, programId: string | null): EntryResult {
  const entry = findEntry(catalogEntries(bundle), fundId, programId) ?? null;
  const conditions = entry
    ? (bundle.conditions?.filter(
        (condition) => condition.fundId === entry.fund.id && condition.programId === entry.program?.id,
      ) ?? [])
    : [];
  return { entry, conditions, researchDate: researchSnapshotDate(bundle.catalog) };
}

async function parseEvaluations(value: unknown): Promise<Evaluation[]> {
  return (await import("./catalog-requests.ts")).parseEvaluations(value);
}

/**
 * One worker reads and checks the catalog for the whole session and answers each page with what it
 * shows (`catalog-requests.ts`). It is started on the first request and kept. If it fails, every
 * waiting request is refused and the next request starts another.
 */
let worker: Worker | undefined;
let lastId = 0;
const waiting = new Map<number, (reply: { ok: true; value: unknown } | { ok: false }) => void>();
function catalogWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (worker) return worker;
  const started = new Worker(new URL("./catalog-worker.ts", import.meta.url), { type: "module" });
  const fail = () => {
    started.terminate();
    if (worker === started) worker = undefined;
    for (const settle of waiting.values()) settle({ ok: false });
    waiting.clear();
  };
  started.onmessage = (event: MessageEvent<unknown>) => {
    const reply = event.data as { id?: unknown; ok?: unknown; value?: unknown } | null;
    if (typeof reply?.id !== "number") return;
    const settle = waiting.get(reply.id);
    waiting.delete(reply.id);
    settle?.(reply.ok === true ? { ok: true, value: reply.value } : { ok: false });
  };
  started.onerror = fail;
  started.onmessageerror = fail;
  return (worker = started);
}
type Question = CatalogRequest extends infer R ? (R extends unknown ? Omit<R, "id" | "sources"> : never) : never;
function ask(port: Worker, question: Question, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    const abort = () => {
      waiting.delete(id);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    waiting.set(id, (reply) => {
      signal?.removeEventListener("abort", abort);
      if (reply.ok) resolve(reply.value);
      else reject(new Error("The catalog could not load."));
    });
    try {
      port.postMessage({ ...question, id, sources: sources() });
    } catch {
      waiting.delete(id);
      reject(new Error("The catalog could not load."));
    }
  });
}

let loaded: Promise<Bundle> | undefined;
/** The catalog once it has loaded in this session, so a page opened again shows it at once. */
let ready: Bundle | undefined;
/** The bundle the worker holds too, which it can rank without being sent it again. */
let shared: Bundle | undefined;
export function loadedCatalog(): Bundle | undefined {
  return ready;
}
export function loadCatalog(retry = false): Promise<Bundle> {
  if (retry) {
    loaded = undefined;
    ready = undefined;
  }
  const port = catalogWorker();
  return (loaded ??= (
    port
      ? // The worker ran the same checks (`parseBundle`) before sending it, so it is not checked twice.
        ask(port, { kind: "bundle", retry }).then((value) => (shared = value as Bundle))
      : readCatalog(sources())
  )
    .then((bundle) => (ready = bundle))
    .catch((error: unknown) => {
      loaded = undefined;
      throw error;
    }));
}

/**
 * One opportunity record, without copying the 3.6 MB catalog onto the main thread. When the page
 * already holds the catalog it answers at once; otherwise only this record and its conditions
 * cross back from the worker.
 */
export async function loadOpportunityEntry(
  fundId: string,
  programId: string | null,
  retry = false,
): Promise<EntryResult> {
  if (ready && !retry) return entryFromBundle(ready, fundId, programId);
  const port = catalogWorker();
  if (!port) return entryFromBundle(await loadCatalog(retry), fundId, programId);
  return (await ask(port, { kind: "entry", fundId, programId, retry })) as EntryResult;
}

/**
 * Home's closing-soon strip. Where the page already holds the catalog it works it out at once;
 * otherwise only the four cards and the count come back from the worker, never the catalog.
 */
export async function loadClosingSoon(now: Date, retry = false): Promise<ClosingSoon> {
  if (ready && !retry) return closingSoonOf(ready, now);
  const port = catalogWorker();
  if (!port) return closingSoonOf(await loadCatalog(retry), now);
  return (await ask(port, { kind: "closing-soon", now: now.toISOString(), retry })) as ClosingSoon;
}

/** Ranks the catalog the shared worker already holds, without transferring the bundle to the page. */
export async function rankInWorker(project: Project, signal: AbortSignal): Promise<Evaluation[]> {
  signal.throwIfAborted();
  const port = catalogWorker();
  if (!port) return (await import("./engine.ts")).evaluateCatalog(await loadCatalog(), project);
  return parseEvaluations(await ask(port, { kind: "rank", project, retry: false }, signal));
}

export async function rankCatalog(bundle: Bundle, project: Project, signal: AbortSignal): Promise<Evaluation[]> {
  signal.throwIfAborted();
  if (typeof Worker === "undefined") return (await import("./engine.ts")).evaluateCatalog(bundle, project);
  const port = bundle === shared ? catalogWorker() : null;
  if (port) return parseEvaluations(await ask(port, { kind: "rank", project, retry: false }, signal));
  // A bundle the worker does not hold, such as the example world's, goes to a worker of its own.
  const raw = await new Promise<unknown>((resolve, reject) => {
    const ranker = new Worker(new URL("./rank-worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => {
      ranker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    ranker.onmessage = (event) => {
      cleanup();
      if (event.data?.ok) resolve(event.data.results);
      else reject(new Error("The local matching result could not be checked."));
    };
    ranker.onerror = () => {
      cleanup();
      reject(new Error("The local matcher could not start."));
    };
    ranker.onmessageerror = () => {
      cleanup();
      reject(new Error("The local matching result could not be read."));
    };
    try {
      ranker.postMessage({
        catalog: bundle.catalog,
        rules: { version: 1, rules: bundle.rules },
        conditions: bundle.conditions === null ? null : { version: 1, conditions: bundle.conditions },
        project,
      });
    } catch {
      cleanup();
      reject(new Error("The local matcher could not receive your card."));
    }
  });
  return parseEvaluations(raw);
}
