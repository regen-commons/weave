import { record, uuid } from "./account-contract.ts";

// The browser reads this module too, so it holds no Node code; pulse-tokens.ts makes and hashes tokens.

/** A token in an email link: 32 bytes as base64url. */
export function isPulseToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

/** How often a project's weekly update comes (D50). */
export const PULSE_FREQUENCIES = ["weekly", "fortnightly", "monthly"] as const;
export type PulseFrequency = (typeof PULSE_FREQUENCIES)[number];

/** The address checks Platform makes, made first here: lower case, at most 254 characters, a dotted domain. */
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;

export function pulseAddress(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 320) return null;
  const address = value.trim().toLowerCase();
  return address.length >= 6 && address.length <= 254 && ADDRESS.test(address) ? address : null;
}

/** What a signed-in person asks of their own subscription to one project's weekly update. */
export type PulseCommand =
  | { action: "pulse_state"; workspaceId: string }
  | { action: "pulse_subscribe"; workspaceId: string; email: string; frequency: PulseFrequency }
  | { action: "pulse_frequency"; workspaceId: string; frequency: PulseFrequency }
  | { action: "pulse_unsubscribe"; workspaceId: string };

const isFrequency = (value: unknown): value is PulseFrequency =>
  typeof value === "string" && (PULSE_FREQUENCIES as readonly string[]).includes(value);

/** Exactly the fields each command takes. Throws on anything else. */
export function parsePulseCommand(input: unknown): PulseCommand {
  const v = record(input);
  const keys = v.action === "pulse_subscribe" ? ["action", "workspaceId", "email", "frequency"]
    : v.action === "pulse_frequency" ? ["action", "workspaceId", "frequency"]
      : v.action === "pulse_state" || v.action === "pulse_unsubscribe" ? ["action", "workspaceId"] : null;
  if (!keys || Object.keys(v).length !== keys.length || keys.some(key => !Object.hasOwn(v, key)) || !uuid(v.workspaceId))
    throw Error("invalid_pulse_command");
  if (v.action === "pulse_subscribe") {
    const email = pulseAddress(v.email);
    if (!email || !isFrequency(v.frequency)) throw Error("invalid_pulse_command");
    return { action: "pulse_subscribe", workspaceId: v.workspaceId, email, frequency: v.frequency };
  }
  if (v.action === "pulse_frequency") {
    if (!isFrequency(v.frequency)) throw Error("invalid_pulse_command");
    return { action: "pulse_frequency", workspaceId: v.workspaceId, frequency: v.frequency };
  }
  return { action: v.action as "pulse_state" | "pulse_unsubscribe", workspaceId: v.workspaceId };
}

/** Where one person's subscription to one project stands, as Platform answers it. */
export interface PulseState {
  status: "none" | "pending" | "subscribed";
  email: string | null;
  frequency: PulseFrequency | null;
  /** When a waiting confirmation stops working. */
  expiresAt: string | null;
  /** Whether the project has a listing public now; with none, nothing is sent. */
  hasListings: boolean;
  /** Sending is off here: nothing new can be asked for, and a subscription can still be ended. */
  paused?: boolean;
}

const timestamp = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw Error("invalid_pulse_state");
  return new Date(value).toISOString();
};

export function parsePulseState(input: unknown): PulseState & { sendConfirmation?: boolean } {
  const v = record(input);
  const status = v.status;
  if (status !== "none" && status !== "pending" && status !== "subscribed") throw Error("invalid_pulse_state");
  if (typeof v.hasListings !== "boolean") throw Error("invalid_pulse_state");
  const email = status === "none" ? null : pulseAddress(v.email);
  const frequency = status === "none" ? null : isFrequency(v.frequency) ? v.frequency : undefined;
  if ((status !== "none" && (!email || !frequency)) || (v.sendConfirmation !== undefined && typeof v.sendConfirmation !== "boolean")
      || (v.paused !== undefined && typeof v.paused !== "boolean"))
    throw Error("invalid_pulse_state");
  const expiresAt = status === "pending" ? timestamp(v.expiresAt) : null;
  if (status === "pending" && !expiresAt) throw Error("invalid_pulse_state");
  return { status, email, frequency: frequency ?? null, expiresAt, hasListings: v.hasListings,
    ...(v.paused === undefined ? {} : { paused: v.paused }),
    ...(v.sendConfirmation === undefined ? {} : { sendConfirmation: v.sendConfirmation }) };
}

/** A link from an email, followed in Weave with no sign-in. */
export type PulseLink = { action: "confirm" | "unsubscribe" | "accurate"; token: string };

export function parsePulseLink(input: unknown): PulseLink {
  const v = record(input);
  if (Object.keys(v).length !== 2 || !isPulseToken(v.token) ||
      (v.action !== "confirm" && v.action !== "unsubscribe" && v.action !== "accurate")) throw Error("invalid_pulse_link");
  return { action: v.action, token: v.token };
}

/** What following a link did. Never says whether another person's address is subscribed. */
export type PulseLinkResult =
  | { status: "confirmed"; frequency: PulseFrequency }
  | { status: "unsubscribed" | "expired" | "lapsed" | "not_found" }
  | { status: "accurate"; confirmed: number; changed: number }
  | { status: "already_confirmed" };

export function parsePulseLinkResult(action: PulseLink["action"], input: unknown): PulseLinkResult {
  const v = record(input);
  const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
  if (v.status === "not_found" || v.status === "lapsed" || (action === "confirm" && v.status === "expired")) return { status: v.status };
  if (action === "confirm" && v.status === "confirmed" && isFrequency(v.frequency)) return { status: "confirmed", frequency: v.frequency };
  if (action === "unsubscribe" && v.status === "unsubscribed") return { status: "unsubscribed" };
  if (action === "accurate" && v.status === "confirmed" && count(v.confirmed) && count(v.changed))
    return { status: "accurate", confirmed: v.confirmed as number, changed: v.changed as number };
  if (action === "accurate" && v.status === "already_confirmed") return { status: "already_confirmed" };
  throw Error("invalid_pulse_link_result");
}
