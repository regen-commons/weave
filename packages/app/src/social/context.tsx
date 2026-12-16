import { createContext, useContext, useRef, useState, useEffect, type ReactNode } from "react";
import type { SocialService, SocialState } from "./fixture.ts";
import type { LiveSocialService } from "./live.ts";
import { useAccount } from "../account/context.tsx";
import { useDraft } from "../describe/use-draft.ts";
import { navigate } from "../router.tsx";
import { teamWorkspacePath } from "../routes.ts";

export type SocialView = {
  state: SocialState;
  refresh(): void;
  today: string;
  loading?: boolean;
  problem?: string | null;
  consent?: boolean;
  reload?(): Promise<void>;
  /** Development-only HTTP fixtures must not navigate to a real external editor. */
  synthetic?: boolean;
};

export const SocialContext = createContext<(SocialView & (
  { mode: "fixture"; service: SocialService } | { mode: "live"; service: LiveSocialService }
)) | null>(null);

export function useSocialFixture() {
  const value = useContext(SocialContext);
  return value?.mode === "fixture" ? value : null;
}
export const useSocial = () => useContext(SocialContext);

const EMPTY_STATE: SocialState = {
  identity: null,
  saved: null,
  project: null,
  visit: null,
  shared: null,
  published: null,
  records: [],
  workspaces: [],
  reminders: [],
  leads: [],
  notifications: { funding: false, partners: false },
};
const EMPTY_STATUS = { loading: false, problem: null as string | null, consent: false };

const loadLive = () =>
  Promise.all([
    import("./live.ts"),
    import("./project-choice.ts"),
    import("../account/sign-in.ts"),
    import("../account/client.ts"),
  ]);

/**
 * Signed-out placeholder service: returns the empty state without pulling live.ts, project creation,
 * import or editor-handoff code into the entry bundle. Any action loads the live module on demand.
 */
function signedOutService(loadService: () => Promise<LiveSocialService>): LiveSocialService {
  return {
    snapshot: () => EMPTY_STATE,
    status: () => EMPTY_STATUS,
    subscribe: () => () => {},
    dispose: () => {},
    syncAccount: () => {},
    reload: async () => {},
    signIn: async () => (await loadService()).signIn(),
    signOut: async () => (await loadService()).signOut(),
    linkProject: async (...args) => (await loadService()).linkProject(...args),
    openWorkspace: async (...args) => (await loadService()).openWorkspace(...args),
    createProject: async (...args) => (await loadService()).createProject(...args),
    requestWorkspace: async (...args) => (await loadService()).requestWorkspace(...args),
    checkAgain: async () => (await loadService()).checkAgain(),
    clearCard: async () => (await loadService()).clearCard(),
    approveSetup: async (...args) => (await loadService()).approveSetup?.(...args),
    recoverWorkspace: async (...args) => (await loadService()).recoverWorkspace?.(...args),
  };
}

export function LiveSocialProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const latestAccount = useRef(account.state);
  latestAccount.current = account.state;
  const { controller } = useDraft();
  const [live, setLive] = useState<LiveSocialService | null>(null);
  const [view, setView] = useState(() => ({ state: EMPTY_STATE, ...EMPTY_STATUS }));
  const liveRef = useRef<LiveSocialService | null>(null);
  liveRef.current = live;

  const userId = account.state?.user?.id;
  const available = account.state?.available;
  const needsLive = !!userId || account.expectsAccount;

  const createReal = async (): Promise<LiveSocialService> => {
    const [{ createLiveSocialService }, { choiceStorage }, { continueToCertified }, { accountRequest }] = await loadLive();
    return createLiveSocialService({
      account: latestAccount.current ?? { available: false, fixture: false, user: null },
      controller,
      refreshAccount: account.refresh,
      confirmAccount: account.confirm,
      signedOut: account.signedOut,
      storage: (() => { try { return window.sessionStorage; } catch { return undefined; } })(),
      choices: choiceStorage(),
      openWorkspace: (id) => navigate(teamWorkspacePath(id)),
      signIn: () => continueToCertified(
        controller,
        window.location.pathname,
        (returnTo) => accountRequest("", { returnTo }, "/api/sign-in"),
        (target) => window.location.assign(target),
      ),
    });
  };

  useEffect(() => {
    if (!needsLive) {
      setLive(null);
      setView({ state: EMPTY_STATE, ...EMPTY_STATUS });
      return;
    }
    let active = true;
    let instance: LiveSocialService | undefined;
    let unsubscribe: (() => void) | undefined;
    void createReal().then((created) => {
      if (!active) {
        created.dispose();
        return;
      }
      instance = created;
      setLive(created);
      const update = () => setView({ state: created.snapshot(), ...created.status() });
      update();
      unsubscribe = created.subscribe(update);
      if (latestAccount.current) created.syncAccount(latestAccount.current);
      void created.reload();
    });
    return () => {
      active = false;
      unsubscribe?.();
      instance?.dispose();
    };
  }, [userId, available, controller, needsLive]);

  useEffect(() => {
    if (live && account.state) live.syncAccount(account.state);
  }, [live, account.state]);

  useEffect(() => {
    if (!live) return;
    return controller.subscribe(() => {
      if (latestAccount.current) live.syncAccount(latestAccount.current);
    });
  }, [controller, live]);

  const service = live ?? signedOutService(async () => liveRef.current ?? createReal());
  const current = view.state.identity === service.snapshot().identity
    ? view
    : { state: service.snapshot(), ...service.status() };

  return (
    <SocialContext.Provider
      value={{
        ...current,
        service,
        mode: "live",
        today: new Date().toISOString().slice(0, 10),
        synthetic: import.meta.env.DEV && account.state?.fixture === true,
        refresh: () => setView({ state: service.snapshot(), ...service.status() }),
        reload: service.reload,
      }}
    >
      {children}
    </SocialContext.Provider>
  );
}
