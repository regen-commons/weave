import { navigate, routeSearch } from "../router.tsx";
import { fixtureHref, pathTo } from "../routes.ts";
import { ExampleDoor, type DoorIntent } from "../social/Door.tsx";
import { useSocialFixture } from "../social/context.tsx";
import { useAccount } from "./context.tsx";
import { TaskDialog } from "../ui/TaskDialog.tsx";
import { AccountSection } from "./AccountSection.tsx";
import { doorShows } from "./sign-in.ts";
import { useSetAside } from "./set-aside.ts";

/**
 * The sign-in dialog opened by `useAccountDoor`. Kept in its own module so AccountSection,
 * DeviceBackups and DATA_POLICY stay out of the entry bundle until someone opens the dialog.
 */
export function AccountDoorDialog({
  intent,
  problem,
  onClose,
}: {
  intent: DoorIntent;
  problem: string;
  onClose(): void;
}) {
  const social = useSocialFixture();
  const account = useAccount();
  const setAside = useSetAside();
  return (
    <TaskDialog title="Sign In" open onClose={onClose}>
      {import.meta.env.DEV && social ? (
        <ExampleDoor
          save={false}
          direct={intent === "certified"}
          onDone={(result) => {
            onClose();
            if (result === "signed-in" && intent !== "keep")
              navigate(fixtureHref(pathTo("your-initiatives"), routeSearch(), true));
          }}
        />
      ) : doorShows(intent, !!account.state?.user, setAside) === "another-accounts-card" ? (
        // Signed in as someone else than the card's account, as on a shared device: the card is
        // not offered to this account (DL-055).
        <div className="rc-stack">
          <p>This card belongs to another account. It stays on this device and opens again when that account signs in.</p>
          <div className="rc-action-bar">
            <button
              className="rc-button"
              data-variant="secondary"
              type="button"
              onClick={() => {
                onClose();
                navigate(pathTo("your-initiatives"));
              }}
            >
              Go To Your Initiatives
            </button>
          </div>
        </div>
      ) : (
        // Signed out, the door is the sign-in offer alone. Device backups are in Settings.
        <AccountSection
          autoFocus
          heading={false}
          showBackups={false}
          notice={problem}
          onBeginCard={onClose}
          onNotNow={onClose}
        />
      )}
    </TaskDialog>
  );
}
