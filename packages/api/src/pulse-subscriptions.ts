import { record } from "./account-contract.ts";
import { AccountError } from "./account-provider.ts";
import type { CertifiedProjectProvider } from "./certified-project-provider.ts";
import { requireCertifiedProjectResult, type ProjectActor } from "./project-commands.ts";
import { parseProjectUri } from "./project-index-source.ts";
import { parsePulseState, type PulseCommand, type PulseState } from "./pulse-contract.ts";
import { renderConfirmation } from "./pulse-email.ts";
import type { PulseMail } from "./pulse-run.ts";
import type { PulseSubscriptionStore } from "./pulse-store.ts";
import { addressDigestHex, randomPulseToken, tokenDigestHex, unsubscribeToken } from "./pulse-tokens.ts";

/**
 * A signed-in person's own subscription to one project's weekly update (D50). Like publishing, it needs the
 * authority to publish for the project, checked against Certified now: the repository's own DID for a personal
 * project, or a live group membership with an editor or admin grant, which Platform checks again. Ending one's
 * own subscription needs no authority.
 */
export function createPulseSubscriptions(
  projects: Pick<CertifiedProjectProvider, "getMembership">, store: PulseSubscriptionStore, mail: PulseMail | null,
) {
  const paused = mail === null;
  return async (actor: ProjectActor, command: PulseCommand): Promise<PulseState> => {
    const id = command.workspaceId;
    // Ending one's own subscription works with sending off, and needs no authority.
    if (command.action === "pulse_unsubscribe")
      return { ...parsePulseState(await store.command(actor, id, null, "pulse_unsubscribe", {})), paused };
    if (command.action === "pulse_subscribe" && !mail) throw new AccountError(503, "pulse_unavailable");
    const raw = record(await store.target(actor, id));
    const projectUri = parseProjectUri(raw.projectUri);
    if (raw.repositoryDid !== projectUri.did || (raw.groupDid !== null && raw.groupDid !== projectUri.did))
      throw Error("invalid_pulse_target");
    const groupDid = raw.groupDid as string | null;
    const observedAt = new Date().toISOString();
    const role = groupDid ? requireCertifiedProjectResult(await projects.getMembership(actor.did, groupDid)) : null;
    if (groupDid && !role) {
      // As publishing does: someone Certified says has left loses the grant, and with it the update.
      await store.absent(actor, id, observedAt);
      throw new AccountError(403, "workspace_access_required");
    }
    if (!groupDid && actor.did !== projectUri.did) throw new AccountError(403, "workspace_access_required");

    if (command.action !== "pulse_subscribe") {
      const data = command.action === "pulse_frequency" ? { frequency: command.frequency } : {};
      const { sendConfirmation: _, ...state } = parsePulseState(await store.command(actor, id, role, command.action, data));
      return { ...state, paused };
    }
    const sender = mail!;
    const confirm = randomPulseToken();
    const { sendConfirmation, ...state } = parsePulseState(await store.command(actor, id, role, "pulse_subscribe", {
      email: command.email, frequency: command.frequency, confirmTokenHash: tokenDigestHex(confirm),
      unsubscribeTokenHash: tokenDigestHex(unsubscribeToken(sender.key, id, actor.userId, command.email)),
      addressDigest: addressDigestHex(sender.key, command.email),
    }));
    if (sendConfirmation) {
      // The waiting confirmation lapses in 24 hours if this never arrives, and the run deletes it.
      const sent = await sender.sender.send(command.email, renderConfirmation({ confirmUrl: sender.confirmUrl(confirm),
        frequency: command.frequency }), `weave-pulse-confirm:${tokenDigestHex(confirm)}`);
      if (!sent.ok) throw sent.code === "invalid_recipient"
        ? new AccountError(422, "pulse_address_refused") : new AccountError(503, "pulse_email_unavailable");
    }
    return { ...state, paused };
  };
}
