# Research: a Weave agent for member Telegram groups

Prepared 2026-11-14, updated 2026-12-18. Status: exploration for review, tracked in [issue 316](https://github.com/regen-commons/weave/issues/316). No part of the Telegram agent is built, and nothing is a council decision until it is recorded in [open decisions](../open-decisions.md).

Facts about this repository and the website repository were rechecked on 18 December 2026. Since the first version, personal saves ended, the weekly pulse was built with sending off, and stewards gained a member onboarding checklist. Telegram facts were read from Telegram's own documentation on 14 November 2026, when the Bot API stood at version 10.4, and were not rechecked. Each carries a link. Statements marked **[inference]** are the researcher's reading. Items marked **[unverified]** still need a test.

Companions: [PRD](../04-prd.md#7-functional-requirements) requirements R23, R28 and R34 · [technical spec](../05-technical-spec.md#5-identity-and-access) sections 4.2, 5 and 9 · [saving and accounts](../08-accounts-and-saving.md) · [agent access](../10-agent-access.md) · [catalog maintenance](../../maintenance.md).

## The question

Could a Regen Commons agent be added to a member's Telegram group and linked to their project on Weave, so that:

- the group hears about funding opportunities that suit the project as they arrive;
- funding leads the group shares are checked and added to the catalog when they are new; and
- the feature is reserved for Regen Commons members, as a reason to join?

## Summary

1. It is feasible, as a new bot with its own identity. The council's existing agent should stay a steward tool.
2. Telegram never signs anyone in to Weave. A signed-in Weave session, proven by Certified, authorizes a Telegram group as a place to post.
3. A first version links groups only and stores no Telegram user identity. The user chose this on 14 November 2026. It is safe on one condition: only public information is posted to a group.
4. The largest missing piece is not in Telegram. Regen Commons membership has no link to Weave accounts yet, so a members-only gate has nothing to check.
5. Both directions have something to build on. The weekly pulse already composes a project's update from public data only, and the catalog has a lead queue for what groups share.
6. Four Telegram behaviors need a test with a throwaway bot before the design is fixed. They are listed under [To verify](#to-verify-with-a-throwaway-bot).

## What exists today

### Identity and authority in Weave

- Certified is the only sign-in, and a Weave account is not membership. [Saving and accounts](../08-accounts-and-saving.md#contact-details-and-membership) says both, and adds that future reminders need their own purpose, contact verification and consent.
- The session is an HttpOnly, SameSite=Strict cookie ([account-http.ts](../../../packages/api/src/account-http.ts)). Its access token lasts at most one hour and is renewed for up to 30 days from sign-in ([CERTIFIED.md](../../../packages/api/CERTIFIED.md)). Commands are POST requests with a same-origin `Origin` header and a JSON body of at most 64 KB ([project-http.ts](../../../packages/api/src/project-http.ts)).
- Each linked Certified project has one workspace. For a group project, authority needs a current role in the Certified group, checked with Certified when a command runs, and an access grant of `viewer`, `editor` or `admin` that is not suspended. For a personal project it belongs to the Certified DID that owns the project's repository.
- A scheduled run has no session. The pulse answers this with `private.weave_pulse_can_publish`, which accepts a group grant only when a signed-in command confirmed it with Certified in the last 90 days ([weave-project-pulse.sql](../../../supabase/candidates/weave-project-pulse.sql)).
- The API passes the user, session and DID to a security-definer SQL function, which derives the DID again from the Auth tables before it acts. Each runtime connects as its own restricted role. No service-role key is used ([API guide](../../../packages/api/AGENTS.md)).

Four existing patterns fit this work and should be copied, not reinvented.

| Pattern | Where | What it gives |
|---|---|---|
| Invite tokens | [workspace-invites.ts](../../../packages/api/src/workspace-invites.ts), [weave-workspace-invites.sql](../../../supabase/candidates/weave-workspace-invites.sql) | 32 random bytes as base64url, only the SHA-256 stored, an expiry, a cap of 25 open invites, and a claim that an admin must approve |
| Callback receipt | [certified-project-auth.ts](../../../packages/api/src/certified-project-auth.ts) | The Strict session cookie is not sent on a cross-site callback, so the callback stages a one-use receipt and the app finishes it with a same-origin POST |
| Restricted runtimes | [CERTIFIED.md](../../../packages/api/CERTIFIED.md) | Separate database logins and keys for the identity bridge, the app, project OAuth and workspaces, with the bridge in its own Vercel project |
| Pulse subscription and outbox | [weave-project-pulse.sql](../../../supabase/candidates/weave-project-pulse.sql), [pulse-run.ts](../../../packages/api/src/pulse-run.ts) | An opt-in tied to one project, a lapse when authority ends, a job login of its own, leased sends and an unknown state for a send with no answer |

### Membership

- Member profiles live in `public.members` in the [website repository](https://github.com/regen-commons/website). A profile is an individual or an organization. It has no account, email or Telegram column.
- Standing is one of `unconfirmed`, `active`, `paused` or `ended`, and it is not public. It defaults to `unconfirmed`, and the website's [membership guide](https://github.com/regen-commons/website/blob/d9de008890e781f45c6316cc79ea29e279185123/docs/membership-management.md) says existing profiles start there.
- Approving an application creates and links a draft profile when there is none. It does not change standing or grant access.
- Stewards now have an onboarding checklist for each member: welcomed, profile reviewed and first contribution. It does not record a Weave account.
- [Spec 4.2](../05-technical-spec.md#42-accounts-and-membership) plans `weave.profiles.member_id`, set by a steward in the desk, with a mirrored standing. No migration creates it yet.
- R28 already plans three access tiers that stewards can set: open, members-first and members-only. Decision D2 in [open decisions](../open-decisions.md#for-the-council) recommends an open launch and considers members-first for Phase 2.
- In the Weave API code, "membership" already means membership of a Certified group. Regen Commons membership needs its own name in code, such as Commons member and standing.

### Opportunities, the pulse and funding leads

- The catalog is JSON in this repository. Monday discovery and weekly freshness produce draft pull requests that a person reviews. Routines never merge ([catalog guide](../../../research/AGENTS.md)).
- [research/history-intake.json](../../../research/history-intake.json) holds a lead queue. Its `pending` list is empty today, and Monday discovery processes it, as the [catalog-research skill](../../../.claude/skills/catalog-research/SKILL.md#monday-discovery) says. A lead is a pointer to follow to the funder, never evidence of terms.
- The app has a Suggest a fund form with no service behind it. It appears in development builds only ([SuggestFund.tsx](../../../packages/app/src/funding/SuggestFund.tsx)).
- Opportunity matching is plain JavaScript with no browser dependency: `rankFunds` in [dist/matching.mjs](../../../dist/matching.mjs). The app runs it on the device, and the Weave API runs it for assistants and for the pulse ([agent-tools.ts](../../../packages/api/src/agent-tools.ts)).
- Weave has a public, read-only [MCP endpoint](../../../packages/api/MCP.md) with tools to search the fund catalog and public projects.
- The weekly pulse in [spec 9](../05-technical-spec.md#9-pulse-and-email-r23-r24) is built with sending off ([issue 303](https://github.com/regen-commons/weave/issues/303)). Under D50 it belongs to a linked project with published listings and uses public data only. Each update holds at most three new partners and five opportunities closing within 21 days, and an empty week sends nothing ([pulse-compose.ts](../../../packages/api/src/pulse-compose.ts)).

### The council's Telegram agent

The [agent repository](https://github.com/regen-commons/agent) runs a bot for the steward council. It answers in one topic of the stewards' group and posts notices from the website, such as new applications and contact messages, through an authenticated endpoint. It is configured for that one group, and it has no read access to Weave or to the website's database.

Its review of 11 November 2026 proposes Weave additions and says that private project access must wait for an explicit identity and access contract between Telegram users and Weave accounts. This report is a first draft of that contract.

### Telegram, as documented on 14 November 2026

| Fact | What it means here | Source |
|---|---|---|
| Bots in groups run in privacy mode by default. They receive commands addressed to them, replies to their own messages and service messages. Bots added as administrators receive every message. | Do not ask for admin rights. Capture leads only when someone addresses the bot. | [Bot features](https://core.telegram.org/bots/features) |
| Privacy mode is one setting per bot, and group members can see it. | One bot cannot hold two privacy postures for two audiences. | [Bot features](https://core.telegram.org/bots/features) |
| A link of the form `https://t.me/<bot>?startgroup=<payload>` asks the person to choose a group, adds the bot and delivers `/start@<bot> <payload>`. The payload allows up to 64 characters from `A-Z`, `a-z`, `0-9`, `_` and `-`. | A 43-character one-time code fits. | [Bot features](https://core.telegram.org/bots/features) |
| `my_chat_member` updates arrive by default and name the person who made the change. `chat_member` updates do not arrive unless requested. | The bot learns when it is added or removed without extra rights. | [Bot API](https://core.telegram.org/bots/api) |
| `getChatMember` is only guaranteed to work for other users when the bot is an administrator. | The group-admin check needs a test. | [Bot API](https://core.telegram.org/bots/api) |
| When a group becomes a supergroup, messages carry `migrate_to_chat_id` and `migrate_from_chat_id`. | A linked chat id can change and must be swapped. | [Bot API](https://core.telegram.org/bots/api) |
| A webhook can carry a secret in the `X-Telegram-Bot-Api-Secret-Token` header. Telegram repeats a delivery that does not get a 2xx response. | Require the secret, and make processing safe to repeat. | [Bot API](https://core.telegram.org/bots/api) |
| A bot should send at most one message a second to a chat and cannot send more than 20 a minute to a group, with about 30 a second across all chats. A message holds 4,096 characters. | Send a digest, not an alert per match. | [Bot FAQ](https://core.telegram.org/bots/faq), [Bot API](https://core.telegram.org/bots/api) |
| Since Bot API 10.2 a bot can send a group message that only one person sees. | Errors and the membership prompt need not clutter the group. | [Changelog](https://core.telegram.org/bots/api-changelog) |
| Since Bot API 10.0 a bot in guest mode can be mentioned in a chat it has not joined and answer once, without access to history. | A later way to check a fund from any chat. It cannot post digests. | [Bot features](https://core.telegram.org/bots/features) |
| A Mini App opened from a link in a group receives a chat type and an opaque chat instance, not the chat id. | A Mini App cannot bind a group. | [Mini Apps](https://core.telegram.org/bots/webapps) |
| Telegram offers OpenID Connect login with an authorization code and PKCE. The Telegram user id is in an `id` claim under the `profile` scope, separate from `sub`, and the discovery document does not list `id`. | Usable for a person link later, after a test. | [Telegram Login](https://core.telegram.org/bots/telegram-login), [discovery document](https://oauth.telegram.org/.well-known/openid-configuration) |

## Recommendation

### A new bot, not the council agent

- The two audiences need different trust. The council agent carries steward-private notices. One bot token in both the stewards' group and member groups means one mistake or leak reaches both.
- Privacy mode is one setting per bot.
- The council agent is built for one group. Serving many groups means replacing its routing, memory and access checks, which is most of it.

Keep the council agent for steward notices. It can announce new funding leads to stewards through its existing notice endpoint, with a link to the desk.

The link endpoints belong in the Weave API package. The bot should be its own deployment with its own secrets, as the identity bridge is, so that the bot token and the link credentials never share an environment.

### Commands first, conversation later

A conversational agent sends what people write to a cloud model. [Spec 6.6](../05-technical-spec.md#66-consented-cloud-fallback-r10) requires consent that names the provider, model, region and retention before cloud AI runs. A first version should use plain commands. Conversation can follow in direct messages, with that consent.

## Trust model for a first version

Asked whether a first version should also link Telegram users to Weave accounts, the user chose a group link only, on 14 November 2026. No Telegram user identity is stored.

```mermaid
flowchart LR
  G[Telegram group] -->|"one-time code (to build)"| W[Project workspace]
  W -->|"access grant or repository ownership (exists)"| A[Weave account]
  A -->|"steward claim code (to build)"| M[Commons member]
```

| Link | Proven by | State |
|---|---|---|
| Telegram group to workspace | A one-time code minted in Weave, claimed by the bot in the group, then confirmed in Weave | To build |
| Workspace to Weave account | The access grant, or ownership of the repository for a personal project | Exists |
| Weave account to Commons member | A claim code issued by a steward | To build |

The condition for this choice is that nothing private goes to a group. A group is an audience Weave cannot see: anyone the group admits can read what the bot posts. Posts carry catalog facts, published listings and links to Weave, never team drafts or eligibility answers. Anything drawn from a team draft, direct messages and per-person settings all need the [person link](#the-person-link-later) first.

Telegram group linking should be recorded as a contact channel, not an identity. It cannot create a session, recover an account or merge accounts, so the [Certified-only decision](../open-decisions.md#certified-only-sign-in-and-private-saving) stands. That decision rules out an account-linking screen, so this reading needs its own entry in open decisions. The work touches authentication, row-level security and steward commands, which the root guide treats as [critical](../../../AGENTS.md#change-criticality).

## Linking a group

```mermaid
sequenceDiagram
  participant A as Workspace admin
  participant W as Weave (signed in)
  participant T as Telegram group
  participant B as Bot runtime
  A->>W: Ask for a group link
  W-->>A: One-time link, valid ten minutes
  A->>T: Open the link and choose the group
  T->>B: Bot added, start command with the code
  B->>B: Check group admin, claim the code
  B->>T: Post two check words
  A->>W: Confirm the words and consent
  W-->>A: Link active
```

| Step | What it proves | Enforced by |
|---|---|---|
| Mint | The person is signed in with Certified, is an `admin` of the workspace and a current member of its Certified group, or owns the repository of a personal project, and the workspace is entitled | The same path as creating an invite: a fresh check with Certified, then the SQL function that derives the DID again |
| Add | The person can add bots to that group | Telegram |
| Claim | The code is live and unused, the chat is a group, and the sender is a group admin | The bot runtime: a Bot API lookup, then an atomic claim on the code's hash |
| Confirm | The admin is looking at the group where the code landed, and agrees to what will be posted | Two words shown in Weave and posted by the bot, with every mint check run again |

Code rules follow the invite table: 32 random bytes as base64url, only the SHA-256 stored, single use, and a cap per workspace. The expiry is ten minutes, not seven days, because the code probably shows in the group chat **[unverified]**.

The two check words exist because a group title is text an attacker controls. If a leaked code is redeemed in another group, the words appear there and not in the admin's own group, so the admin has nothing to confirm.

A code sent by an anonymous group admin can be accepted, because a message sent as the group itself can only come from one of its admins **[inference]**. Messages sent as any other chat are refused.

## Two runtimes

The webhook has no Weave session. It cannot pass a user, session and DID for SQL to check, so its authority must be narrower.

| Runtime | Called by | May | May not |
|---|---|---|---|
| Link | The browser, with the session cookie | Mint, confirm, list and revoke | Act without a verified actor |
| Bot | Telegram's webhook and the scheduled sender | Record an update, claim a code, mark a chat removed or moved, record a funding lead, claim and complete a delivery | Mint or confirm a code, or read `weave`, `weave_workspace`, `auth` or `members` |

The bot runtime asks whether it may deliver to a chat and receives yes or no. If the bot token or its database login leaks, an attacker can post to linked groups as the bot and spoil pending codes. They cannot create a link or read a team draft.

## Webhook requirements

- Require the secret header before parsing the body, and refuse every request when the secret is not configured.
- Record each `update_id` with a processing lease and a completion mark. Marking an update as seen before the work is done loses it when the work fails.
- Authorize on numeric ids only. Usernames and titles are display text.
- Ask for the minimum: privacy mode on, no admin rights, and updates limited to `message`, `my_chat_member` and `callback_query`.
- Leave groups that hold no active link after a short grace period.
- Log fixed event names, as the identity bridge does. Keep codes, ids and message text out of logs.

## Membership and the members-only gate

- **One mechanism.** A steward issues a one-time claim code for a member profile, individual or organization, under the same token rules. Redeeming it in a signed-in Weave session links the profile to the account, records the DID and stays revocable. Nothing is matched by email, which [saving and accounts](../08-accounts-and-saving.md#failures-and-recovery) forbids.
- **The rule.** A workspace is entitled while one of its active admins, or the owner of a personal project, holds a link to a member whose standing is `active`.
- **Where it is checked.** In one SQL function, at mint, at confirm and on every send. The bot runtime never reads `members`.
- **The tier.** Express the gate through the R28 access tiers, per feature, so the council can loosen or tighten it without a code change.
- **Privacy.** Standing is steward data. When it lapses, pause delivery and tell the workspace admins in Weave. Do not post the reason in the group.
- **Tone.** Explain the gate once, with the way to join. The PRD sets no target for membership, because a target invites pressure ([success measures](../04-prd.md#10-success-measures)).

Two things must happen before the gate can work: the claim code and link are built in the steward desk, and stewards confirm standing for current members. The onboarding checklist is a natural place to issue the code.

## Opportunities to the group

- **Cadence.** A weekly digest. The pulse caps in spec 9 and Telegram's group limit both point away from an alert per match.
- **Selection in a first version.** Reuse the pulse composer, so the group sees what the project's email update would show. It reads only published listings and the funder catalog, so no new consent to read private work is needed. Confirming the link is the opt-in to posting.
- **Projects with nothing published.** They have no pulse. Themes and regions that the admin chooses for the group could fill the gap later.
- **Links that must stay out.** The pulse email carries "still accurate" and unsubscribe links that act for one subscriber. A group post must never include them.
- **Content.** Program, funder, deadline, the official link and a Weave link. Say that a fund may fit and point to the official call. An opportunity is never an eligibility decision.
- **Delivery.** Queue each digest with a lease. Treat a send whose result is unknown as unknown: do not send it again, as the pulse does for email. Whether `sendMessage` accepts an idempotency key was not checked **[unverified]**.

## Funding leads from the group

1. Someone replies to a message with the bot's capture command, or forwards the message to the bot. With privacy mode on, the bot sees nothing else. Whether the reply carries the original message in privacy mode is **[unverified]**.
2. The bot keeps the link and the sender's own note. It does not keep other people's messages.
3. The bot answers at once: already in the catalog, with the Weave link, or new and queued for checking. It compares the link with each record's `website`, `evidenceUrl` and source fields.
4. A new lead enters a private queue. The same service receives suggestions from the app's Suggest a fund form.
5. A steward reviews the queue in the desk. Accepted leads are exported to `pending` in `research/history-intake.json` through a draft pull request.
6. Monday discovery follows each lead to the funder's own page and proposes catalog changes in its usual draft pull request, which a person merges.
7. When a lead is listed, the bot tells the group that shared it.

This repository is public. Only the link, a name and a neutral source tag are exported. Group names, people and message text stay out. Credit to a project appears only if the project asks for it.

Any server that fetches a submitted link must allow HTTPS only, refuse credentials and private addresses, and set a timeout.

## Lifecycle

| Event | Effect |
|---|---|
| The bot is removed, or a send is refused | The link is marked removed and sends stop |
| The group becomes a supergroup | The chat id is swapped from the migration message |
| The admin who linked the group leaves the workspace | The link stays while another active admin remains, as published listings do today |
| The workspace has no active admin | Delivery pauses until an admin is restored |
| The linked project is deleted or unlisted | Delivery pauses, as matching does |
| No active admin holds an active member link | Delivery pauses and admins are told in Weave |
| The workspace is deleted | The link is deleted and the bot leaves the group |

A scheduled send has no session, so it cannot ask Certified for current group membership. Use the pulse's rule: a group project's link lapses when no signed-in command has confirmed the admin in 90 days.

## What a first version accepts

- No direct messages, personal digests or per-person credit for leads.
- A code is not bound to its sender. A leaked code could be redeemed in another group. The check words and the confirmation in Weave catch that, and the content is public either way.
- Limits on capture apply to a chat, not a person.
- A member can link a group they do not run if its admin redeems the code for them. A cap on links per workspace bounds this.

## The person link, later

Add it when Telegram users need to act as themselves: direct messages, per-person settings, or anything drawn from a team draft. It does not change the group tables.

| | OpenID Connect | One-time code sent to the bot |
|---|---|---|
| Proof | Telegram signs an `id_token` for the bot's client id | The bot receives the code from that person's own account |
| Phishing | The flow is bound to one browser by state, PKCE and a cookie | A relayed code can link the wrong account, so both sides must confirm |
| Fit | Copies the callback receipt pattern | Copies the group code |
| Open question | Whether `id` is present and equals the id the bot sees. The documented flow has no `nonce` or `prompt` | None. The id is the one the bot uses |

Either way, store a keyed hash of the Telegram user id, allow one live link per Telegram account, and fail on conflict without saying which account holds it. Unlinking is allowed from either side.

## To verify with a throwaway bot

1. Whether the `startgroup` code is delivered in privacy mode and whether it shows in the group chat.
2. Whether a bot that is not an administrator can check that a sender is one, through `getChatMember` or `getChatAdministrators`.
3. Whether a command sent as a reply carries the original message, with its links, in privacy mode.
4. Whether a message from an anonymous admin arrives with the group as its sender.

One more check waits for the person link: whether the `id_token` carries `id`, and whether it equals the id in bot updates.

## Decisions requested

| Question | Recommendation | Owner |
|---|---|---|
| Is this feature members-only or members-first? | Members-only for linking a group. Everyone in a linked group sees the digest. | Council |
| Which member profiles may hold a claim code? | Individuals and organizations. | Council |
| Does a redeemed claim code link at once? | Yes. Record the DID and keep the link revocable. | Council, with stewards |
| Is Telegram group linking a contact channel under the Certified-only decision? | Yes. Record it in open decisions. | Council, with the lead builder |
| What can a link attach to? | A linked Certified project, personal or group, with published listings, as the pulse does. | Builders |
| Do leads carry credit in the public catalog? | Not by default. Only when the project asks. | Council |
| Who operates the bot, and under what name? | A new bot in the Regen Commons team, deployed apart from the app. | Builders |

## Suggested order

1. The suggestion service, the private lead queue and steward review. This needs no Telegram work and gives the app's form a service.
2. The member claim code and the entitlement check, in the steward desk. It can run alongside step 1.
3. The checks with a throwaway bot.
4. The bot runtime, group linking, the digest from the pulse composer, and capture. Turn the email pulse on first ([issue 303](https://github.com/regen-commons/weave/issues/303)), so the composer is proven before it has a second channel.
5. Later: digests by chosen themes, the person link, and conversation in direct messages.

## Method and limits

- Read in this repository: the platform plan, and the parts of `packages/api`, `supabase/candidates`, `research/`, `dist/` and the app's funding code that this report cites.
- Rechecked on 18 December 2026: this repository at `develop` commit `e36270a`, and the website repository at commit `d9de008` for its migrations and membership guide.
- Read in the council agent's repository at commit `fd5517e`, still its latest on 18 December 2026: its two routes, its main library modules, its README and its review.
- Read on 14 November 2026: the Telegram pages linked above.
- Not inspected: production data, hosted configuration and live bot behavior. No request was sent to Telegram's Bot API.
