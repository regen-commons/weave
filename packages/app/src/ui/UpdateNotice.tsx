import { useId, useSyncExternalStore } from "react";
import { dismissAppUpdate, getAppUpdateState, subscribeAppUpdate } from "../register-worker.ts";
import { Icon } from "./Icon.tsx";

const SERVER_STATE = { available: false, dismissed: false } as const;

/**
 * Surfaces a quiet notice when a newer release of Weave has finished installing in the background
 * while this tab or installed app stayed open. Pressing Refresh loads the new version at once;
 * Not Now hides the notice while still letting the next non-form page navigation upgrade cleanly.
 */
export function UpdateNotice({
  form,
  onRefresh = () => window.location.reload(),
}: {
  form: boolean;
  onRefresh?: () => void;
}) {
  const state = useSyncExternalStore(subscribeAppUpdate, getAppUpdateState, () => SERVER_STATE);
  const title = useId();
  if (!state.available || state.dismissed) return null;
  // Only the status line is announced as a live region so assistive technology does not read
  // the action buttons as part of the announcement (WCAG 4.1.3).
  return (
    <section className="rc-notice" data-tone="info" aria-labelledby={title}>
      <Icon name="info" />
      <div className="rc-notice-body">
        <p className="rc-notice-title" id={title} role="status">
          A newer version of Weave is ready.
        </p>
        <p>
          {form
            ? "Refresh when you are ready. Your draft stays on this device."
            : "Refresh to load the latest pages and funding dates."}
        </p>
        <div className="rc-action-bar">
          <button className="rc-button" data-variant="secondary" type="button" onClick={onRefresh}>
            Refresh
          </button>
          <button className="rc-button" data-variant="quiet" type="button" onClick={dismissAppUpdate}>
            Not Now
          </button>
        </div>
      </div>
    </section>
  );
}
