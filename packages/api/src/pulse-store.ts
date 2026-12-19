import postgres from "postgres";
import { AccountError } from "./account-provider.ts";
import type { ProjectActor } from "./project-commands.ts";
import { connectRestrictedIndexDatabase, JOB } from "./project-index-db.ts";
import type { PulseLink } from "./pulse-contract.ts";
import type { PulsePayload } from "./pulse-email.ts";
import type { PulseJobStore } from "./pulse-run.ts";

/** The workspace runtime's pulse functions (D50). Never exposed through PostgREST. */
export interface PulseSubscriptionStore {
  target(actor: ProjectActor, workspaceId: string): Promise<unknown>;
  command(actor: ProjectActor, workspaceId: string, role: string | null, action: string, data: Record<string, unknown>): Promise<unknown>;
  /** Certified says the person has left the group: their grant is suspended, as publishing does. */
  absent(actor: ProjectActor, workspaceId: string, observedAt: string): Promise<unknown>;
  link(action: PulseLink["action"], digest: Buffer): Promise<unknown>;
}

const known: Record<string, [number, string]> = {
  PT400: [400, "invalid_pulse_command"], PT401: [401, "sign_in_required"], PT403: [403, "workspace_edit_required"],
  PT404: [404, "not_found"], PT429: [429, "rate_limited"],
};

async function one(run: () => PromiseLike<readonly { result: unknown }[]>) {
  try {
    const [row] = await run();
    if (!row) throw Error("missing_pulse_result");
    return row.result;
  } catch (error) {
    if (error instanceof postgres.PostgresError) {
      if (error.code === "PT409") throw new AccountError(409, error.message === "listing_required" ? "listing_required" : "pulse_conflict");
      const status = known[error.code];
      if (status) throw new AccountError(...status);
    }
    throw new AccountError(503, "pulse_unavailable");
  }
}

export function createPulseSubscriptionStore(sql: postgres.Sql): PulseSubscriptionStore {
  return {
    target: (actor, id) => one(() => sql`select weave_workspace.content_target(
      ${actor.userId}::uuid,${actor.sessionId}::uuid,${actor.did},${id}::uuid) as result`),
    command: (actor, id, role, action, data) => one(() => sql`select weave_workspace.pulse_command(
      ${actor.userId}::uuid,${actor.sessionId}::uuid,${actor.did},${id}::uuid,${role},${action},
      ${JSON.stringify(data)}::text::jsonb) as result`),
    absent: (actor, id, observedAt) => one(() => sql`select weave_workspace.support_command(
      ${actor.userId}::uuid,${actor.sessionId}::uuid,${actor.did},${id}::uuid,${null},${null},'support_membership_absent',
      ${JSON.stringify({ observedAt })}::text::jsonb) as result`),
    link: (action, digest) => one(() => action === "confirm"
      ? sql`select weave_workspace.pulse_confirm(${digest}::bytea) as result`
      : action === "unsubscribe" ? sql`select weave_workspace.pulse_unsubscribe(${digest}::bytea) as result`
        : sql`select weave_workspace.pulse_accurate(${digest}::bytea) as result`),
  };
}

/** The daily run's restricted login, which must hold weave_pulse_job and nothing else. */
export async function connectPulseJob(url: string, ca: string | undefined): Promise<PulseJobStore> {
  const sql = await connectRestrictedIndexDatabase(url, "weave_pulse_job", JOB, { ca });
  const value = async (run: () => PromiseLike<readonly { result: unknown }[]>) => {
    const [row] = await run();
    return row?.result;
  };
  return {
    prune: () => value(() => sql`select private.weave_pulse_prune() as result`),
    due: limit => value(() => sql`select private.weave_pulse_due(${limit}::integer) as result`),
    inputs: id => value(() => sql`select private.weave_pulse_inputs(${id}::uuid) as result`),
    enqueue: (id, payload: PulsePayload | null, digest) => value(() => sql`select private.weave_pulse_enqueue(
      ${id}::uuid, ${payload === null ? null : JSON.stringify(payload)}::text::jsonb, ${digest}::bytea) as result`),
    claim: limit => value(() => sql`select private.weave_pulse_claim(${limit}::integer) as result`),
    rekey: (id, digest) => value(() => sql`select private.weave_pulse_rekey(${id}::uuid, ${digest}::bytea) as result`),
    result: (id, messageId, failure) => value(() => sql`select private.weave_pulse_result(${id}::uuid, ${messageId}, ${failure}) as result`),
    close: () => sql.end({ timeout: 5 }),
  };
}
