import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from "react";
import { pathTo, matchRoute } from "../routes.ts";
import type { DoorIntent } from "../social/Door.tsx";
import { doorOnReturn } from "./sign-in.ts";

const LazyAccountDoorDialog = lazy(() =>
  import("./AccountDoorDialog.tsx").then((module) => ({ default: module.AccountDoorDialog })),
);

/** Opens the door. `problem` is a sign-in failure from the page that sent the person here, said at the door. */
const DoorContext = createContext<((intent?: DoorIntent, problem?: string) => void) | null>(null);
/** Where an earlier build kept the door's place while the person left to save, cleared on the way back. */
const SAVING_KEY = "weave.door.saving";
function forgetSaving(): void {
  try {
    window.sessionStorage.removeItem(SAVING_KEY);
  } catch {
    // Storage is off, so nothing was kept.
  }
}
/** The one account door. Sign-in returns to the task; nothing is saved privately (DL-155). */
export function AccountDoorProvider({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState("");
  // Coming back from Certified opens the door again only to say why a sign-in did not finish, unless
  // the page shows the account itself. A finished sign-in comes back to the page alone.
  const [intent, setIntent] = useState<DoorIntent | null>(() =>
    doorOnReturn(
      new URLSearchParams(window.location.search).get("account"),
      // Nothing is saved privately any more (DL-155), so the door never reopens to save.
      false,
      [pathTo("settings"), pathTo("your-initiatives")].includes(window.location.pathname) ||
        matchRoute(window.location.pathname)?.name === "team-workspace",
    ),
  );
  useEffect(() => {
    forgetSaving();
    const url = new URL(window.location.href);
    if (url.searchParams.has("account")) {
      url.searchParams.delete("account");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, []);
  return (
    <DoorContext.Provider value={(next = "keep", note = "") => { setProblem(note); setIntent(next); }}>
      {children}
      {intent !== null && (
        <Suspense fallback={null}>
          <LazyAccountDoorDialog intent={intent} problem={problem} onClose={() => setIntent(null)} />
        </Suspense>
      )}
    </DoorContext.Provider>
  );
}
export function useAccountDoor() {
  const open = useContext(DoorContext);
  if (!open) throw new Error("AccountDoorProvider is required");
  return open;
}
