import { useEffect, useId, useState, type FormEvent } from "react";
import { AccountFailure } from "../account/client.ts";
import { StatusLine } from "../ui/StatusLine.tsx";
import { TaskDialog } from "../ui/TaskDialog.tsx";
import {
  checkedAddress, FREQUENCY_CHOICES, offered, weeklyUpdate, weeklyUpdateLine, weeklyUpdateProblem,
  type PulseFrequency, type PulseState,
} from "./weekly-update.ts";

/**
 * The weekly update row beside a project's public listings (D50), for someone who can publish for it. Nothing
 * shows while sending is off, for someone who cannot publish, or before anything from the project is public.
 */
export function WeeklyUpdate({ workspaceId, refreshVersion = 0 }: { workspaceId: string; refreshVersion?: number }) {
  const [state, setState] = useState<PulseState | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [frequency, setFrequency] = useState<PulseFrequency>("weekly");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  useEffect(() => {
    const controller = new AbortController();
    weeklyUpdate({ action: "pulse_state", workspaceId }, controller.signal).then(
      (found) => { if (!controller.signal.aborted) setState(found); },
      () => { if (!controller.signal.aborted) setState(null); });
    return () => controller.abort();
  }, [workspaceId, refreshVersion]);
  if (!state || !offered(state)) return null;

  function start() {
    setEmail(state?.email ?? "");
    setFrequency(state?.frequency ?? "weekly");
    setProblem(null);
    setOpen(true);
  }
  async function run(command: Parameters<typeof weeklyUpdate>[0]) {
    setBusy(true);
    setProblem(null);
    try {
      setState(await weeklyUpdate(command));
      setOpen(false);
    } catch (error) {
      setProblem(weeklyUpdateProblem(error instanceof AccountFailure ? error.code : undefined));
    } finally {
      setBusy(false);
    }
  }
  const subscribed = state.status === "subscribed";
  const address = checkedAddress(email);
  // A new address needs its own confirmation; the same confirmed one only changes how often.
  const confirming = !subscribed || address !== state.email;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!address) { setProblem(weeklyUpdateProblem("invalid_project_command")); return; }
    void run(confirming ? { action: "pulse_subscribe", workspaceId, email: address, frequency }
      : { action: "pulse_frequency", workspaceId, frequency });
  }
  return (
    <>
      <StatusLine actions={state.paused ? (
        // While sending is off nothing can be changed, only ended.
        <button className="rc-button" data-variant="secondary" data-size="sm" type="button" disabled={busy}
          onClick={() => void run({ action: "pulse_unsubscribe", workspaceId })}>
          Stop Weekly Update
        </button>
      ) : (
        <button className="rc-button" data-variant="secondary" data-size="sm" type="button" onClick={start}>
          {state.status === "none" ? "Get Weekly Update" : "Change Weekly Update"}
        </button>
      )}>{problem && !open ? problem : weeklyUpdateLine(state)}</StatusLine>
      <TaskDialog title="Weekly Update" open={open} onClose={() => setOpen(false)} blockClose={busy}>
        <form className="rc-form" onSubmit={submit} noValidate>
          <p className="rc-prose">
            Each update names new partners for your public listings and funding that closes within three weeks. It is made only
            from public listings and the funder catalog. It is not eligibility.
          </p>
          <div className="rc-field">
            <label htmlFor={`${id}-email`}>Email address</label>
            <p className="rc-hint" id={`${id}-email-hint`} role={problem ? "alert" : undefined}>
              {problem ?? "Used only for this update. Weave asks you to confirm it, and deletes it when you unsubscribe."}
            </p>
            <input className="rc-input" id={`${id}-email`} type="email" autoComplete="email" inputMode="email" required
              aria-describedby={`${id}-email-hint`} aria-invalid={problem ? true : undefined} value={email} disabled={busy}
              data-task-focus onChange={(event) => { setEmail(event.target.value); setProblem(null); }} />
          </div>
          <fieldset className="rc-choice-group">
            <legend>How often</legend>
            {FREQUENCY_CHOICES.map((choice) => (
              <label className="rc-choice" key={choice.value}>
                <input className="rc-check" type="radio" name={`${id}-frequency`} value={choice.value} disabled={busy}
                  checked={frequency === choice.value} onChange={() => setFrequency(choice.value)} />
                <span className="rc-choice-text">
                  <span className="rc-choice-title">{choice.label}</span>
                  <span className="rc-choice-note">{choice.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="rc-action-bar">
            <button className="rc-button" data-variant="primary" type="submit" disabled={busy}>
              {busy ? "Sending" : confirming ? "Send Confirmation" : "Save"}
            </button>
            {state.status !== "none" && (
              <button className="rc-button" data-variant="secondary" type="button" disabled={busy}
                onClick={() => void run({ action: "pulse_unsubscribe", workspaceId })}>
                Stop Weekly Update
              </button>
            )}
          </div>
        </form>
      </TaskDialog>
    </>
  );
}
