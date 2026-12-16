import { useEffect, useMemo, type ReactNode } from "react";
import type { FixtureContext } from "../fixtures.ts";
import type { DeviceDraft } from "./contracts.ts";
import type { DraftSnapshot, DraftStore } from "./controller.ts";
import type { DeviceRemoval, DraftBackup } from "./repository.ts";
import { newDraft } from "./blank.ts";
import { keepCheckedHint } from "./checked-hint.ts";
import { DraftContext } from "./draft-context.ts";

/**
 * Loads the real draft controller (IndexedDB and Zod validation) asynchronously on mount, so the
 * entry bundle can render the first view before pulling validation schemas or storage code.
 */
class LazyDraftController implements DraftStore {
  private snapshot: DraftSnapshot = { draft: newDraft(), storage: "loading", error: null, ready: false, drafts: [] };
  private listeners = new Set<() => void>();
  private real: DraftStore | null = null;
  private loading: Promise<DraftStore> | undefined;
  private pendingChanges: ((draft: DeviceDraft) => DeviceDraft)[] = [];
  private loadReal: () => Promise<DraftStore>;
  constructor(loadReal: () => Promise<DraftStore>) {
    this.loadReal = loadReal;
  }
  getSnapshot = (): DraftSnapshot => (this.real ? this.real.getSnapshot() : this.snapshot);
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private notify() {
    for (const listener of this.listeners) listener();
  }
  private ensure(): Promise<DraftStore> {
    if (this.real) return Promise.resolve(this.real);
    return (this.loading ??= this.loadReal().then((controller) => {
      this.real = controller;
      controller.subscribe(() => this.notify());
      const queued = this.pendingChanges.splice(0);
      for (const update of queued) controller.change(update);
      this.notify();
      return controller;
    }));
  }
  async initialize(): Promise<void> {
    const controller = await this.ensure();
    await controller.initialize();
  }
  change(update: (draft: DeviceDraft) => DeviceDraft): DeviceDraft {
    if (this.real) return this.real.change(update);
    const next = update(this.snapshot.draft);
    this.pendingChanges.push(update);
    this.snapshot = { ...this.snapshot, draft: next, storage: "memory" };
    this.notify();
    void this.ensure().then((controller) => controller.initialize());
    return next;
  }
  async lookAgain(): Promise<void> {
    return (await this.ensure()).lookAgain();
  }
  async backups(): Promise<DraftBackup[]> {
    return (await this.ensure()).backups();
  }
  async startNew(): Promise<DeviceDraft> {
    return (await this.ensure()).startNew();
  }
  async startNewInitiative(leave?: AbortSignal): Promise<DeviceDraft> {
    return (await this.ensure()).startNewInitiative(leave);
  }
  async open(id: string): Promise<DeviceDraft> {
    return (await this.ensure()).open(id);
  }
  async replace(next: DeviceDraft, signal?: AbortSignal): Promise<void> {
    return (await this.ensure()).replace(next, signal);
  }
  async deleteBackup(backup: DraftBackup): Promise<DeviceRemoval> {
    return (await this.ensure()).deleteBackup(backup);
  }
  async discardCurrent(): Promise<DeviceRemoval & { backup: string }> {
    return (await this.ensure()).discardCurrent();
  }
  async amend(id: string, update: (draft: DeviceDraft) => DeviceDraft | null): Promise<boolean> {
    return (await this.ensure()).amend(id, update);
  }
  async retire(id: string): Promise<boolean> {
    return (await this.ensure()).retire(id);
  }
  async settled(): Promise<void> {
    if (!this.real && !this.loading) return;
    return (await this.ensure()).settled();
  }
  retry(): void {
    if (this.real) this.real.retry();
    else void this.initialize();
  }
}

const device = new LazyDraftController(() => import("./device-controller.ts").then((module) => module.deviceController()));

export function DraftProvider({ fixture, children }: { fixture?: FixtureContext; children: ReactNode }) {
  const controller = useMemo<DraftStore>(() => {
    if (import.meta.env.DEV && fixture) {
      return new LazyDraftController(() =>
        import("./fixture-controller.ts").then((module) => module.fixtureController(fixture)),
      );
    }
    return device;
  }, [fixture?.describe, fixture?.intake, fixture?.scenario, fixture?.drafts, !!fixture]);
  useEffect(() => {
    void controller.initialize();
  }, [controller]);
  // The device remembers, as a flag only, whether its draft holds a checked card, so a page can hold
  // the right room before the draft opens next time. Examples never write it.
  useEffect(() => (fixture ? undefined : keepCheckedHint(controller)), [controller, !!fixture]);
  useEffect(() => {
    if (!!fixture) return;
    const warn = (event: BeforeUnloadEvent) => {
      const current = controller.getSnapshot();
      if (["saving", "memory"].includes(current.storage) && current.draft.revision > 0)
        event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [controller, !!fixture]);
  useEffect(() => {
    if (!!fixture) return;
    // An older tab still on the released build writes to that build's own storage and cannot say
    // so. Coming back to this tab is when its words are looked for (DL-114).
    const look = () => {
      if (document.visibilityState === "visible") void controller.lookAgain();
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [controller, !!fixture]);
  return <DraftContext.Provider value={{ controller, fixture: !!fixture }}>{children}</DraftContext.Provider>;
}
