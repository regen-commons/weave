import {
  isPulseToken, parsePulseLinkResult, parsePulseState, pulseAddress,
  type PulseFrequency, type PulseLink, type PulseLinkResult, type PulseState,
} from "@weave/api/pulse-contract";
import { AccountFailure, accountRequest } from "../account/client.ts";
import { projectRequest } from "./projects-client.ts";

/**
 * A project's weekly update (D50): one email about partners for its public listings and funding closing soon,
 * made only from public data, for someone who can publish for the project and confirms their address.
 */
export type { PulseFrequency, PulseState } from "@weave/api/pulse-contract";

export const FREQUENCY_CHOICES: readonly { value: PulseFrequency; label: string; note: string }[] = [
  { value: "weekly", label: "Every week", note: "On Monday, when there is something new." },
  { value: "fortnightly", label: "Every two weeks", note: "Every other Monday, when there is something new." },
  { value: "monthly", label: "Every four weeks", note: "Every fourth Monday, when there is something new." },
];
const EVERY: Record<PulseFrequency, string> = { weekly: "every week", fortnightly: "every two weeks", monthly: "every four weeks" };

export type WeeklyUpdateCommand =
  | { action: "pulse_state"; workspaceId: string }
  | { action: "pulse_subscribe"; workspaceId: string; email: string; frequency: PulseFrequency }
  | { action: "pulse_frequency"; workspaceId: string; frequency: PulseFrequency }
  | { action: "pulse_unsubscribe"; workspaceId: string };

export async function weeklyUpdate(command: WeeklyUpdateCommand, signal?: AbortSignal,
  request: typeof projectRequest = projectRequest): Promise<PulseState> {
  const answer = await request(command, signal);
  try {
    const { sendConfirmation: _, ...state } = parsePulseState(answer);
    return state;
  } catch {
    throw new AccountFailure("pulse_unavailable");
  }
}

/** Whether the row shows at all: only where it can work for this person. A subscription always shows, so it can be ended. */
export const offered = (state: PulseState | null) => state !== null && (state.status !== "none" || (state.hasListings && !state.paused));

const time = (value: string) => new Intl.DateTimeFormat("en", { weekday: "long", hour: "numeric", minute: "2-digit" }).format(new Date(value));

export function weeklyUpdateLine(state: PulseState): string {
  if (state.paused && state.status !== "none")
    return `Weekly updates are paused for now. Weave keeps ${state.email} for this until you stop them.`;
  if (state.status === "pending")
    return `Waiting for you to confirm ${state.email}. Open the link in that email by ${time(state.expiresAt!)}.`;
  if (state.status === "subscribed")
    return `A weekly update goes to ${state.email} ${EVERY[state.frequency!]}.${state.hasListings ? "" : " Nothing is sent while no listing is public."}`;
  return "Get a weekly email about new partners for your public listings and funding that closes soon.";
}

/** What to say when a change did not go through. Nothing here repeats an address. */
export function weeklyUpdateProblem(code: string | undefined): string {
  switch (code) {
    case "rate_limited": return "Too many confirmation emails were asked for. Try again in an hour.";
    case "listing_required": return "Make a need or offer public first. The update is about your public listings.";
    case "pulse_address_refused": return "That address could not take email. Check it and try again.";
    case "pulse_email_unavailable": return "The confirmation email could not be sent. Try again in a minute.";
    case "workspace_edit_required":
    case "workspace_access_required": return "Only people who can publish for this project can get its weekly update.";
    case "invalid_project_command": return "Check the address. It needs a name, an @ and a domain, such as name@example.org.";
    case "connection_failed": return "Reconnect, then try again.";
    default: return "The weekly update could not be changed. Try again.";
  }
}

/** The address as Weave would send to it, or null when it is not one. */
export const checkedAddress = (value: string) => pulseAddress(value);

/** The token an email link carries after `#t=`, which never reaches a server. */
export function linkToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/u, "")).get("t");
  return isPulseToken(token) ? token : null;
}

export async function followLink(link: PulseLink, request: typeof accountRequest = accountRequest): Promise<PulseLinkResult> {
  const answer = await request("", link, "/api/pulse");
  try { return parsePulseLinkResult(link.action, answer); }
  catch { throw new AccountFailure("pulse_unavailable"); }
}

/** One page per kind of link: what it is for, its one button, and what following it did. */
export const LINK_PAGES: Record<PulseLink["action"], { title: string; intro: string; action: string }> = {
  confirm: {
    title: "Confirm Your Weekly Update",
    intro: "Confirm this address to get the weekly update you asked for in Weave. It is made only from public listings and the funder catalog.",
    action: "Confirm Weekly Update",
  },
  unsubscribe: {
    title: "Unsubscribe From The Weekly Update",
    intro: "Stop the weekly update for this project. Weave deletes the address.",
    action: "Unsubscribe",
  },
  accurate: {
    title: "Confirm Your Public Listings",
    intro: "Say your project's public listings are still accurate. This only records the date. Nothing is published or withdrawn.",
    action: "Still Accurate",
  },
};

export function linkOutcome(result: PulseLinkResult): { tone: "success" | "info" | "warning"; line: string } {
  switch (result.status) {
    case "confirmed": return { tone: "success", line: `Confirmed. The update comes ${EVERY[result.frequency]}, when there is something new.` };
    case "unsubscribed": return { tone: "success", line: "Unsubscribed. No more weekly updates go to this address, and Weave deleted it." };
    case "accurate":
      if (!result.confirmed) return { tone: "info", line: result.changed
        ? "Your listings have changed since the update, so there was nothing to confirm. Check them in Your Initiative."
        : "There was nothing left to confirm." };
      return { tone: "success", line: result.changed
        ? `Confirmed ${result.confirmed === 1 ? "1 listing" : `${result.confirmed} listings`}. ${result.changed === 1 ? "1 listing has" : `${result.changed} listings have`} changed since the update, so check them in Your Initiative.`
        : `Confirmed ${result.confirmed === 1 ? "your listing" : `all ${result.confirmed} listings`}. Thank you.` };
    case "already_confirmed": return { tone: "info", line: "Already confirmed from this update. Nothing more to do." };
    case "expired": return { tone: "warning", line: "This link has expired, and Weave deleted the address. Ask for the update again in Your Initiative." };
    case "lapsed": return { tone: "warning", line: "You can no longer publish for this project, so its update has stopped." };
    case "not_found": return { tone: "warning", line: "This link has already been used or no longer works." };
  }
}
