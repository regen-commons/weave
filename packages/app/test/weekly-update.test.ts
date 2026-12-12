import assert from "node:assert/strict";
import { test } from "node:test";
import { AccountFailure } from "../src/account/client.ts";
import {
  checkedAddress, followLink, LINK_PAGES, linkOutcome, linkToken, offered, weeklyUpdate, weeklyUpdateLine, weeklyUpdateProblem,
  type PulseState,
} from "../src/initiative/weekly-update.ts";

// D50: the weekly update row and its email links. Synthetic addresses only.
const workspaceId = "30000000-0000-4000-8000-000000000001";
const token = "a".repeat(43);
const none: PulseState = { status: "none", email: null, frequency: null, expiresAt: null, hasListings: true };

test("the row shows only where it can work, and says where the update stands", () => {
  assert.equal(offered(null), false, "nothing shows while sending is off or the person cannot publish");
  assert.equal(offered({ ...none, hasListings: false }), false, "nothing is offered before a listing is public");
  assert.equal(offered(none), true);
  assert.equal(offered({ status: "subscribed", email: "pat@example.org", frequency: "weekly", expiresAt: null, hasListings: false }), true,
    "a subscriber always sees their own subscription");
  assert.equal(offered({ ...none, paused: true }), false, "nothing new is offered while sending is off");
  assert.equal(offered({ status: "subscribed", email: "pat@example.org", frequency: "weekly", expiresAt: null, hasListings: true, paused: true }),
    true, "a paused subscription still shows, so it can be ended");
  assert.equal(weeklyUpdateLine({ status: "subscribed", email: "pat@example.org", frequency: "weekly", expiresAt: null, hasListings: true, paused: true }),
    "Weekly updates are paused for now. Weave keeps pat@example.org for this until you stop them.");
  assert.match(weeklyUpdateLine(none), /new partners for your public listings and funding that closes soon/u);
  assert.equal(weeklyUpdateLine({ status: "subscribed", email: "pat@example.org", frequency: "fortnightly", expiresAt: null, hasListings: false }),
    "A weekly update goes to pat@example.org every two weeks. Nothing is sent while no listing is public.");
  assert.match(weeklyUpdateLine({ status: "pending", email: "pat@example.org", frequency: "weekly", expiresAt: "2026-11-30T07:00:00Z", hasListings: true }),
    /^Waiting for you to confirm pat@example\.org\. Open the link in that email by /u);
  for (const line of [weeklyUpdateLine(none), ...["rate_limited", "listing_required", "pulse_address_refused", "workspace_edit_required", undefined]
    .map(weeklyUpdateProblem)]) assert.ok(!/[\u2014\u2192]/u.test(line), "no em dash or arrow");
});

test("an address is checked as Weave sends to it", () => {
  assert.equal(checkedAddress(" Pat@Example.ORG "), "pat@example.org");
  for (const value of ["pat", "pat@example", "pat @example.org", ""]) assert.equal(checkedAddress(value), null, value);
});

test("a link's code comes from the fragment, and an unexpected answer is a failure", async () => {
  assert.equal(linkToken(`#t=${token}`), token);
  for (const hash of ["", "#", "#t=short", `#x=${token}`, `#t=${token}!`]) assert.equal(linkToken(hash), null, hash);
  const answer = async () => ({ status: "confirmed", confirmed: 2, changed: 1 });
  assert.deepEqual(await followLink({ action: "accurate", token }, answer as never), { status: "accurate", confirmed: 2, changed: 1 });
  await assert.rejects(followLink({ action: "unsubscribe", token }, (async () => ({ status: "subscribed" })) as never),
    (error: unknown) => error instanceof AccountFailure && error.code === "pulse_unavailable");
  await assert.rejects(weeklyUpdate({ action: "pulse_state", workspaceId }, undefined, (async () => ({ status: "maybe" })) as never),
    (error: unknown) => error instanceof AccountFailure && error.code === "pulse_unavailable");
});

test("each link page says what it does and what happened, and still accurate never claims to publish", () => {
  assert.match(LINK_PAGES.accurate.intro, /Nothing is published or withdrawn/u);
  assert.equal(linkOutcome({ status: "accurate", confirmed: 2, changed: 0 }).line, "Confirmed all 2 listings. Thank you.");
  assert.equal(linkOutcome({ status: "accurate", confirmed: 1, changed: 1 }).line,
    "Confirmed 1 listing. 1 listing has changed since the update, so check them in Your Initiative.");
  assert.equal(linkOutcome({ status: "accurate", confirmed: 0, changed: 0 }).tone, "info");
  assert.equal(linkOutcome({ status: "expired" }).tone, "warning");
  assert.match(linkOutcome({ status: "unsubscribed" }).line, /deleted it/u);
  assert.match(linkOutcome({ status: "confirmed", frequency: "monthly" }).line, /every four weeks/u);
});
