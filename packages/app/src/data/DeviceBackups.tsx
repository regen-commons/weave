import { busyProps } from "../account/busy.ts";
import { useAccount } from "../account/context.tsx";
import { belongsToAnotherAccount } from "../account/ownership.ts";
import { useSetAside } from "../account/set-aside.ts";
import { useEffect, useId, useState } from "react";
import { useDraft } from "../describe/use-draft.ts";
import { hasDraft } from "../describe/blank.ts";
import type { DraftBackup } from "../describe/repository.ts";
import {
  backupDeleteWarning,
  backupLine,
  BACKUPS_SHOWN,
  deviceRemovalFailure,
  discardedMessage,
  discardWarning,
  draftTime,
  draftTitle,
  listedBackups,
  removedBackupMessage,
  restoreWarning,
} from "../describe/device-removal.ts";
import { TaskDialog } from "../ui/TaskDialog.tsx";

type Step = { kind: "restore" | "delete"; backup: DraftBackup } | { kind: "current" };
const TITLES = { restore: "Restore This Backup?", delete: "Delete This Backup?", current: "Remove This Draft From This Device?" };

/**
 * This browser's backups, one compact row each: the name, when it last changed, and Restore and
 * Delete. A long history shows its newest few and offers the rest. Restoring opens the backup as
 * its own draft and backs up a stored draft it replaces, and deleting is for good; each asks first
 * and names exactly what it acts on. Versions that another tab's edit replaced are listed here too
 * (DL-112). With `manage`, the draft this tab is on can also be removed after it is kept as a backup.
 */
export function DeviceBackups({ manage = false, disabled = false }: { manage?: boolean; disabled?: boolean }) {
  const id = useId();
  const { controller, draft, ready } = useDraft();
  const account = useAccount();
  const setAside = useSetAside();
  const [stored, setBackups] = useState<DraftBackup[]>([]);
  // Another account's backups stay on the device and out of this account's list, as its cards do (DL-055).
  const backups = stored.filter((item) => !belongsToAnotherAccount(item.draft, account.state?.user?.id));
  const [all, setAll] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);
  const reload = () => controller.backups().then(setBackups, () => {});
  // Loading or restoring a card keeps the previous draft as a backup, so list again whenever the draft changes.
  useEffect(() => { void reload(); }, [controller, draft.id, draft.updatedAt]);
  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      setResult({ text: await action(), failed: false });
    } catch (error) {
      setResult({ text: deviceRemovalFailure(error), failed: true });
    } finally {
      setStep(null);
      setBusy(false);
      await reload();
    }
  }
  const current = manage && hasDraft(draft) && !setAside;
  // Settings has a place for backups whether or not there are any; elsewhere an empty list is left out.
  if (!backups.length && !current && !result && !manage) return null;
  const listed = listedBackups(backups, all);
  const ask = (next: Step) => { setResult(null); setStep(next); };
  return (
    <section className="rc-stack" aria-label="Device backups" aria-busy={busy}>
      {backups.length > 0 ? (
        <ul className="rc-record-list" id={`${id}-list`}>
          {listed.map((item) => {
            const name = `${draftTitle(item.draft)}, ${draftTime(item.draft)}`;
            return (
              <li key={item.key} className="rc-record-row" data-layout="actions">
                <div className="rc-record-text">
                  <p className="rc-record-title">{draftTitle(item.draft)}</p>
                  <p className="rc-meta">{backupLine(item.draft)}</p>
                </div>
                <div className="rc-action-bar">
                  <button className="rc-button" data-variant="secondary" data-size="sm" type="button"
                    disabled={busy || disabled} aria-label={`Restore ${name}`}
                    onClick={() => ask({ kind: "restore", backup: item })}>
                    Restore
                  </button>
                  <button className="rc-button" data-variant="quiet" data-size="sm" type="button"
                    disabled={busy || disabled} aria-label={`Delete this backup: ${name}`}
                    onClick={() => ask({ kind: "delete", backup: item })}>
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rc-meta">No backups on this device yet.</p>
      )}
      {(backups.length > BACKUPS_SHOWN || current) && (
        <div className="rc-action-bar">
          {backups.length > BACKUPS_SHOWN && (
            <button className="rc-button" data-variant="quiet" data-size="sm" type="button"
              aria-expanded={all} aria-controls={`${id}-list`} onClick={() => setAll((value) => !value)}>
              {all ? "Show Fewer Backups" : `Show All ${backups.length} Backups`}
            </button>
          )}
          {current && (
            <button className="rc-button" data-variant="quiet" data-size="sm" type="button"
              disabled={busy || disabled || !ready} onClick={() => ask({ kind: "current" })}>
              Remove This Draft From This Device
            </button>
          )}
        </div>
      )}
      {result && (
        <p className="rc-notice" data-tone={result.failed ? "warning" : "info"} role={result.failed ? "alert" : "status"}>
          {result.text}
        </p>
      )}
      <TaskDialog title={TITLES[step?.kind ?? "delete"]} open={!!step} onClose={() => setStep(null)} blockClose={busy}>
        {step && (
          <div className="rc-stack">
            <p>
              {step.kind === "current"
                ? discardWarning(draft)
                : step.kind === "restore"
                  ? restoreWarning(step.backup.draft)
                  : backupDeleteWarning(step.backup.draft)}
            </p>
            {busy && <p role="status">{step.kind === "restore" ? "Restoring" : "Removing"}</p>}
            <div className="rc-action-bar">
              {step.kind === "restore" ? (
                <button className="rc-button" data-variant="primary" type="button" {...busyProps(busy)} data-task-focus
                  onClick={() => void run(async () => {
                    await controller.replace(step.backup.draft);
                    return "Device backup restored.";
                  })}>
                  <span>Restore Backup</span>
                  {busy && <span className="rc-spinner" aria-hidden="true" />}
                </button>
              ) : (
                <button className="rc-button" data-variant="danger" type="button" {...busyProps(busy)}
                  onClick={() => void run(async () => step.kind === "current"
                    ? discardedMessage(await controller.discardCurrent())
                    : removedBackupMessage(await controller.deleteBackup(step.backup)))}>
                  <span>{step.kind === "current" ? "Remove From This Device" : "Delete This Backup"}</span>
                  {busy && <span className="rc-spinner" aria-hidden="true" />}
                </button>
              )}
              <button className="rc-button" data-variant="quiet" type="button" disabled={busy}
                data-task-focus={step.kind === "restore" ? undefined : true} onClick={() => setStep(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </TaskDialog>
    </section>
  );
}
