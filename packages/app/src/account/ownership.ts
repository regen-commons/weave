import type { DeviceDraft } from "../describe/contracts.ts";

/** The account a card on this device belongs to: the one that saved it, or is saving it now. */
export function cardOwner(draft: DeviceDraft): string | null {
  return draft.account.saved?.owner ?? draft.account.pending?.owner ?? null;
}

/**
 * Whether the card on this device belongs to another account than the one signed in now (DL-055).
 * A saved card belongs to the account that saved it. A card nobody has saved belongs to the
 * accounts that opened it from their Certified project (`chosenBy`), and otherwise to whoever uses
 * the device. Signed out, nothing is set aside.
 */
export function belongsToAnotherAccount(
  draft: DeviceDraft,
  accountId: string | null | undefined,
  chosenBy: readonly string[] = [],
): boolean {
  if (!accountId) return false;
  const owner = cardOwner(draft);
  if (owner !== null) return owner !== accountId;
  return chosenBy.length > 0 && !chosenBy.includes(accountId);
}

/**
 * A save was asked for a card that belongs to another account. A card is never copied into
 * another account (DL-055), so nothing is sent and the card stays as it is on the device.
 */
export class AnotherAccountsCard extends Error {
  constructor() {
    super(
      "This card belongs to another account, so it was not saved. It stays on this device and opens again when that account signs in.",
    );
  }
}
