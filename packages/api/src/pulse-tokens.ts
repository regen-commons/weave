import { createHash, createHmac, randomBytes } from "node:crypto";
export { isPulseToken } from "./pulse-contract.ts";

/**
 * The tokens in a weekly update's links (D50). Each is 32 bytes as base64url. Platform keeps only the SHA-256 of
 * the token's text, so reading the database never yields a working link. The confirmation token is random and
 * sent once. The unsubscribe and "still accurate" tokens are derived from WEAVE_PULSE_TOKEN_KEY, which Platform
 * does not hold, so the weekly run can put them in every email without storing them.
 */
/** The digest Platform stores and looks a link up by. */
export function tokenDigest(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export const tokenDigestHex = (token: string) => tokenDigest(token).toString("hex");

export const randomPulseToken = () => randomBytes(32).toString("base64url");

/** The key from its base64 setting: at least 32 bytes, or none. */
export function pulseTokenKey(setting: string | undefined): Buffer | null {
  if (!setting || !/^[A-Za-z0-9+/_-]+={0,2}$/u.test(setting)) return null;
  const key = Buffer.from(setting.replaceAll("-", "+").replaceAll("_", "/"), "base64");
  return key.length >= 32 ? key : null;
}

const derive = (key: Buffer, purpose: string) => createHmac("sha256", key).update(`weave-pulse:${purpose}`).digest("base64url");

/** One person's unsubscribe link for one project and address. A new address gets a new link, so an earlier
 * mailbox cannot unsubscribe the current one. */
export const unsubscribeToken = (key: Buffer, workspaceId: string, userId: string, email: string) =>
  derive(key, `unsubscribe:${workspaceId}:${userId}:${email}`);

/** The keyed digest Platform counts confirmation emails to one address by, so its counter holds no address. */
export const addressDigestHex = (key: Buffer, email: string) =>
  createHmac("sha256", key).update(`weave-pulse:address:${email}`).digest("hex");

/** The "still accurate" link in one subscription's update for one week. */
export const accurateToken = (key: Buffer, subscriptionId: string, week: string) =>
  derive(key, `accurate:${subscriptionId}:${week}`);
