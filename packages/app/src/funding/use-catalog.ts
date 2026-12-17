import { startTransition, useEffect, useState } from "react";
import { hasCheckedCard } from "../describe/checked-hint.ts";
import type { Bundle, Entry, Evaluation } from "./contracts.ts";
import {
  loadCatalog,
  loadClosingSoon,
  loadedCatalog,
  loadOpportunityEntry,
  rankCatalog,
  rankInWorker,
} from "./client.ts";
import type { ClosingSoon, Condition, EntryResult } from "./catalog-requests.ts";
import { catalogEntries, findEntry, researchSnapshotDate } from "./entry-fund.ts";
import { FIRST_FUNDS } from "./first-funds-data.ts";
import { closingSoonFromFirstFunds } from "./first-funds.ts";
import { fundingPreviews } from "../home.ts";
import { useDraft } from "../describe/use-draft.ts";
import type { DeviceDraft } from "../describe/contracts.ts";
import { keptAsks } from "../intake/finish.ts";
import { useSetAside } from "../account/set-aside.ts";
export type FundingSubject = Pick<DeviceDraft, "id" | "confirmed" | "funding" | "needs" | "offers">;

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

function fundingSubjectKey(draft: FundingSubject): string {
  const asks = (["needs", "offers"] as const)
    .flatMap((kind) => keptAsks(draft, kind))
    .flatMap((ask) => [ask.title, ask.description, ask.purpose, ask.audience])
    .filter((words): words is string => !!words?.trim());
  return JSON.stringify({
    id: draft.id,
    confirmed: draft.confirmed,
    funding: { ...draft.funding, editor: null },
    asks,
  });
}

/**
 * The funding catalog, loaded once and shared, so Home and Funding read the same request. An
 * example bundle replaces it in the fixture world. With `idle`, the first load waits until the
 * browser is idle, so the catalog never delays a page's first paint. With `enabled` off nothing is
 * loaded, as when the shortlist shows initiatives only.
 */
export function useCatalogBundle(example?: Bundle, { idle = false, enabled = true }: { idle?: boolean; enabled?: boolean } = {}) {
  const [bundle, setBundle] = useState<Bundle | undefined>(() => example ?? loadedCatalog());
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(() => !(example ?? loadedCatalog()));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const known = example ?? (attempt === 0 ? loadedCatalog() : undefined);
    if (!known && !enabled) return;
    if (known) {
      setBundle(known);
      setLoading(false);
      setFailed(false);
      return;
    }
    let active = true;
    setLoading(true);
    setFailed(false);
    const load = () => {
      void loadCatalog(attempt > 0)
        .then((value) => {
          if (!active) return;
          startTransition(() => {
            setBundle(value);
            setLoading(false);
          });
        })
        .catch(() => {
          if (!active) return;
          setFailed(true);
          setLoading(false);
        });
    };
    let cancel = () => {};
    if (idle && attempt === 0) cancel = whenIdle(load);
    else load();
    return () => {
      active = false;
      cancel();
    };
  }, [example, attempt, idle, enabled]);
  return { bundle, loading, failed, attempt, retry: () => setAttempt((value) => value + 1) };
}

/**
 * Home's closing-soon strip, without the catalog: the open calls closing soonest, as card-ready
 * entries, and how many close within 30 days. Answered straight from the build-time first-funds
 * snapshot while it is still fresh, so Home never downloads the 3.6 MB catalog; falls back to the
 * catalog worker if the build has aged past its kept deadlines or on retry (Q-01).
 */
export function useClosingSoon(example?: Bundle, { idle = false }: { idle?: boolean } = {}) {
  const known = (fresh = true) => {
    const bundle = example ?? loadedCatalog();
    if (bundle) return closingSoonOf(bundle, new Date());
    return fresh ? closingSoonFromFirstFunds(FIRST_FUNDS, new Date()) : undefined;
  };
  const [value, setValue] = useState<ClosingSoon | undefined>(() => known(true));
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(() => !value);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const now = attempt === 0 ? known(true) : example && closingSoonOf(example, new Date());
    if (now) {
      setValue(now);
      setLoading(false);
      setFailed(false);
      return;
    }
    let active = true;
    setLoading(true);
    setFailed(false);
    const load = () => {
      void loadClosingSoon(new Date(), attempt > 0)
        .then((result) => {
          if (!active) return;
          startTransition(() => {
            setValue(result);
            setLoading(false);
          });
        })
        .catch(() => {
          if (!active) return;
          setFailed(true);
          setLoading(false);
        });
    };
    let cancel = () => {};
    if (idle && attempt === 0) cancel = whenIdle(load);
    else load();
    return () => {
      active = false;
      cancel();
    };
  }, [example, attempt, idle]);
  return {
    upcoming: value?.upcoming ?? [],
    closingSoon: value?.closingSoon ?? 0,
    loading,
    failed,
    retry: () => setAttempt((count) => count + 1),
  };
}

/** Runs a task once the browser is idle, or shortly where it cannot say. Returns a cancel. */
function whenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(task, { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(task, 200);
  return () => clearTimeout(handle);
}

/**
 * One opportunity record, fetched by id from the catalog worker so opening a fund from a link
 * transfers ~3 KiB instead of copying the 3.6 MB catalog onto the main thread.
 */
export function useOpportunityEntry(
  fundId: string,
  programId: string | null,
  example?: Bundle,
  subject?: FundingSubject,
  { compare = true }: { compare?: boolean } = {},
) {
  const device = useDraft();
  const setAside = useSetAside();
  const draft = subject ?? (setAside ? { ...device.draft, confirmed: null } : device.draft);
  const knownNow = () => {
    const bundle = example ?? loadedCatalog();
    return bundle ? entryFromBundle(bundle, fundId, programId) : undefined;
  };
  const [record, setRecord] = useState<EntryResult | undefined>(knownNow);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(() => !knownNow());
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const known = example
      ? entryFromBundle(example, fundId, programId)
      : attempt === 0 && loadedCatalog()
        ? entryFromBundle(loadedCatalog()!, fundId, programId)
        : undefined;
    if (known) {
      setRecord(known);
      setLoading(false);
      setFailed(false);
      return;
    }
    let active = true;
    setLoading(true);
    setFailed(false);
    void loadOpportunityEntry(fundId, programId, attempt > 0)
      .then((value) => {
        if (!active) return;
        startTransition(() => {
          setRecord(value);
          setLoading(false);
        });
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [example, fundId, programId, attempt]);

  const [rank, setRank] = useState<{
    subjectKey: string;
    attempt: number;
    results?: Evaluation[];
    error?: string;
  }>();
  const subjectKey = compare && draft.confirmed ? fundingSubjectKey(draft) : "";
  const current =
    compare && subjectKey && rank?.subjectKey === subjectKey && rank?.attempt === attempt ? rank : undefined;
  useEffect(() => {
    const abort = new AbortController();
    setRank(undefined);
    if (loading || failed || !record?.entry || !compare || !subjectKey) return;
    const request = { subjectKey, attempt };
    setRank(request);
    void import("./profile.ts")
      .then(async ({ projectFromKey }) => {
        let project;
        try {
          project = projectFromKey(subjectKey);
        } catch {
          if (!abort.signal.aborted)
            setRank({
              ...request,
              error: "Your saved funding details need checking. The unranked catalog is available; change those details to continue.",
            });
          return;
        }
        if (!project || !project.description.trim()) {
          if (!abort.signal.aborted) setRank(undefined);
          return;
        }
        const value = example
          ? await rankCatalog(example, project, abort.signal)
          : await rankInWorker(project, abort.signal);
        if (!abort.signal.aborted) setRank({ ...request, results: value });
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setRank({ ...request, error: "The local matcher could not finish. The unranked catalog is available; try again." });
      });
    return () => abort.abort();
  }, [loading, failed, record?.entry, example, subjectKey, attempt, compare]);

  return {
    entry: record?.entry ?? undefined as Entry | undefined,
    conditions: (record?.conditions ?? []) as Condition[],
    researchDate: record?.researchDate ?? null,
    results: current?.results ?? null,
    error: failed ? "The catalog could not load. Your initiative and filter choices are still here." : current?.error ?? "",
    loading,
    ranking: !!current && !current.results && !current.error,
    retry: () => setAttempt((value) => value + 1),
    personalized: hasCheckedCard(draft),
    subjectKnown: !!subject || device.ready,
  };
}

/**
 * The catalog and, unless `compare` is off, how it fits the initiative: the tab's own, or `subject`.
 * With `compare` off, as when someone browses Funding with no initiative, nothing is ranked.
 */
export function useCatalog(example?: Bundle, subject?: FundingSubject, { compare = true }: { compare?: boolean } = {}) {
  const device = useDraft();
  // Another account's card on this device fits nothing for this one (DL-055).
  const setAside = useSetAside();
  const draft = subject ?? (setAside ? { ...device.draft, confirmed: null } : device.draft);
  const { bundle, loading, failed, attempt, retry } = useCatalogBundle(example);
  const [rank, setRank] = useState<{
    bundle: Bundle;
    subjectKey: string;
    attempt: number;
    results?: Evaluation[];
    error?: string;
  }>();
  const subjectKey = compare && draft.confirmed ? fundingSubjectKey(draft) : "";
  // Drop earlier results in the same render as a change of subject or loss of workspace access.
  const current =
    compare && subjectKey && rank?.bundle === bundle && rank?.subjectKey === subjectKey && rank?.attempt === attempt
      ? rank
      : undefined;
  useEffect(() => {
    const abort = new AbortController();
    setRank(undefined);
    if (!bundle || !compare || !subjectKey) return;
    const request = { bundle, subjectKey, attempt };
    setRank(request);
    void import("./profile.ts")
      .then(async ({ projectFromKey }) => {
        let project;
        try {
          project = projectFromKey(subjectKey);
        } catch {
          if (!abort.signal.aborted)
            setRank({
              ...request,
              error: "Your saved funding details need checking. The unranked catalog is available; change those details to continue.",
            });
          return;
        }
        if (!project || !project.description.trim()) {
          if (!abort.signal.aborted) setRank(undefined);
          return;
        }
        const value = await rankCatalog(bundle, project, abort.signal);
        if (!abort.signal.aborted) setRank({ ...request, results: value });
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setRank({ ...request, error: "The local matcher could not finish. The unranked catalog is available; try again." });
      });
    return () => abort.abort();
  }, [bundle, subjectKey, attempt, compare]);
  return {
    bundle,
    results: current?.results ?? null,
    error: failed ? "The catalog could not load. Your initiative and filter choices are still here." : current?.error ?? "",
    loading,
    ranking: !!current && !current.results && !current.error,
    retry,
    personalized: hasCheckedCard(draft),
    /** Whether the card to compare with is known yet. Until the device draft opens, `personalized` is a guess. */
    subjectKnown: !!subject || device.ready,
  };
}
