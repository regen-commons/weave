# Certified authentication bridge

This implements Certified sign-in and private saving on the baseline
`495e95ae6ea27521f355bc7f10af1488a1e290d9`. Certified is the only intended Weave
sign-in. This bridge has no email-code, account-linking, migration, private-initiative
or fixture endpoint. The app uses `/api/sign-in` for the redirect and callback, and
`/api/account` for the session and sign-out. Private Save, Load, the saved-card list and
Delete are retired (DL-155, D49): a save, a delete and a read by ID are refused with
`private_saves_retired`. Email-code actions are removed.

## Runtime boundary

### Shared hosted test

Use the existing shared Supabase project `ztygpuzldujfsqrubxic` for the hosted
Certified test and launch. Its exact relying-party callback is
`https://ztygpuzldujfsqrubxic.supabase.co/auth/v1/callback`. Keep the provider,
issuer and durable signing-key set across redeploys. Leave the website's
existing Site URL and provider settings in place. The isolated credentials and
signing keys below are specific to the earlier proof.

The `Platform` project already had `20261105082413_weave_private_accounts`.
Migration `20261108031732_weave_certified_private_access` installed the
Certified-only access rule and state tables. The prior email-owned initiative was
confirmed to be test data and its row was retained. Migration
`20261108032041_weave_platform_runtime_logins` provisioned the two restricted
logins. Both credentials were rotated and verified over TLS. The shared test
uses `https://auth.regencommons.com` as issuer and
`https://weave-private-preview.vercel.app/api/sign-in` as the Weave return URL.
Allow `https://weave-private-preview.vercel.app/api/sign-in\?state=*` in
Platform's redirect settings so Supabase preserves the one-time state query.
The callback checks the state against the browser cookie and consumes the
attempt once. A hosted check confirmed that Platform still rejects other paths.
Supabase's provider registration uses client ID `weave-platform`. Attach the
issuer hostname to the bridge project and add Vercel's recommended `auth`
CNAME in Namecheap. Preserve the existing Resend records beneath that name.
Verify issuer discovery and the public key IDs before enabling the provider.

The optional email field requires the same `WEAVE_CERTIFIED_EMAIL_HINT_KEY`
on the bridge and app. Use a dedicated random 32-byte base64url key. Deploy the
bridge with the key before enabling the field on the app. The encrypted hint
expires after two minutes and can be used once. The OAuth client registers the
request without the email. The bridge adds the address only to the redirect to
`https://auth.certified.one/oauth/authorize`. The app discloses that the URL
may appear in browser history and request logs. Enable this key only for the
approved hosted test. Verify the code screen and the blank-field path there.

### Earlier isolated Vercel proof

Weave Preview is healthy in `us-east-1` on Postgres 17. Migration
`20261108001446_weave_preview_certified_private_saving` installed private saving,
the Certified access rules and the two restricted runtime role groups together.
Its baseline came from the pinned [website migration][preview-baseline], which
is on the website feature branch. The hosted SQL check saved two synthetic
initiatives, revoked the first session, loaded both with a new session for the
same account and denied access to another account and an email-only session.
The transaction rolled back and left zero Auth users and initiatives. RLS and
grants were checked on all ten tables. The two informational findings concern
private save bookkeeping tables that intentionally deny client access.

[preview-baseline]: https://github.com/regen-commons/regen-commons-site/blob/3a37d9230886a7c6b54711a7fb01afece7d884be/supabase/migrations/20261105082413_weave_private_accounts.sql

[Weave Preview dashboard](https://supabase.com/dashboard/project/jivfrekegfqgepvmmbdg)
was the isolated proof target. API origin: `https://jivfrekegfqgepvmmbdg.supabase.co`.
Register exactly `https://jivfrekegfqgepvmmbdg.supabase.co/auth/v1/callback` as
the bridge relying-party redirect when provisioning its client. Project identifiers
and callback addresses are public configuration; credentials belong in secret stores.

| Component | Recommended preview configuration |
|---|---|
| App | Dedicated Vercel project `weave-private-preview` (`prj_K5dueoJhw4aMHxJQIpdf0oKAkKcz`) at `https://weave-private-preview.vercel.app`. Use `https://weave-private-preview.vercel.app/api/sign-in` as the exact return address. |
| Bridge issuer | `https://weave-certified-preview.vercel.app`. Use this stable project alias for the proof. Each build has its own deployment URL. |
| Bridge host | Dedicated non-production `weave-certified-preview` Vercel project `prj_WsAs3fh2suORqdp7sVZG4CONPzMu`, Node 24 in `iad1`. The project's primary alias tracks the latest deployment. |
| Auth and database | Created: separate `Weave Preview` project `jivfrekegfqgepvmmbdg` in the Regen Commons Free organization, `us-east-1`. No Website data or Auth configuration is copied. |
| Provider | `custom:certified`, client ID `weave-preview`, `openid`, `email_optional: true`, PKCE on, nonce checks on. Certified scope remains `atproto`. |
| Callback registrations | Bridge relying-party redirect is exactly the new project's `/auth/v1/callback`. App return is the fixed preview origin's `/api/sign-in`; verify the generated state query is preserved without enabling wildcard origins. |
| Persistence | Preview-only Postgres state, signing material and independent app/bridge restricted logins. Store wrapping keys, lookup keys and client secret in host secret stores with an operator recovery copy. Never regenerate on deployment. |

This isolated proof used its own keys, relying-party credentials and database.
The shared test now uses the stable issuer described above.

Deploy the bridge with `packages/api/scripts/deploy-bridge.sh` from a clean
checkout of the commit to release: a preview by default, or with `--prod` a
production deployment that is not yet on the domain (`--skip-domain`). Set `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` for `weave-certified-preview`
first. The script installs from the lockfile, runs the typecheck and the bridge
and sign-in tests, builds the bridge as Vercel Build Output with
`scripts/build-bridge.mjs`, and uploads only that with `vercel deploy --prebuilt`.
The output is one Node 26 function, `index.func`, holding the same listener as
`server.ts` bundled with its libraries by the workspace's esbuild, and a route
that sends every path to it. Nothing is installed, built or detected on Vercel,
no `vercel.json` is involved, and the project's settings and environment
variables are left as they are. They still reach the function at run time.

Earlier deploys relied on Vercel detecting `packages/api/server.ts` as a Node
server, with an allowlisted source upload. On 24 November 2026 a CLI deploy of
the whole repository built without error but served no function, so every path
answered Vercel's 404 until it was rolled back. A deployment's own address
cannot show the sign-in itself, because the bridge answers only its issuer's
host. A 421 with `Cache-Control: no-store`, or 503 `sign_in_unavailable` where
that environment has no issuer, shows that the bridge is running. Vercel's
`NOT_FOUND` shows that it is not. Then `vercel promote <url>` moves the domain to
the staged production deployment without rebuilding it. Never promote a preview
and never use the dashboard's Redeploy for this project: Vercel rebuilds both
from the `packages/api` source, which is how the bridge once had no function.
After promoting, expect 200 from `/client-metadata.json` and 204 with
`Server-Timing` from `/warm`, and roll back if either is wrong. The function
requires the stable issuer Host and an HTTPS forwarding header. It discards
incoming forwarding metadata and caps requests per instance. Each warm instance
keeps up to two database connections. Expired state is rejected by the database
and pruned on traffic instead of by a persistent timer.

Vercel marked deployments `dpl_By8d1jL2HFJcy6PBmaphvz3My3UV` and
`dpl_uTBtV36fGHku35stgZu37wy5h9yC` ready. The in-app browser reached the stable
alias before and after the redeploy. Both builds returned `sign_in_unavailable`
as expected before provisioning credentials. The second versioned deployment
URL required Vercel login. The hosted keys, sign-in callback and app save/reload
still need verification.

The preview source bundle pins Bun 1.4.2 because Vercel's default Bun 1.3.14
cannot read this lockfile. The app deployment includes its `api/*.ts` entries
directly so Vercel detects the functions before extracting the archive.
Both runtime logins passed TLS and privilege checks, and the bridge decrypted
the stored signing keys. Bridge deployment `dpl_7aJhSqxRR75XSePwT2yRP6pmuY6w`
serves discovery, public keys and Certified client metadata. App deployment
`dpl_DDdEDMJL1rT3Ypmb1ghdaeZZhYYq` passed hosted sign-in state, cancellation and
replay checks. Supabase provider registration, return URL and Data API exposure
still need configuration before the fresh account test.

Provisioning order:

1. The preview project and schema are ready. The source migration and both
   candidates ran as one transaction. The authorization proof used synthetic
   sessions and the resulting accounts and initiatives were rolled back.
2. Add only `weave` to the Data API's exposed schemas and keep the migration's
   existing narrow grants. Verify a signed-out request is denied before testing
   an authenticated request. Keep `private` and `weave_auth` out of the API.
3. Provision preview-only secrets and signing keys once through an operator
   database connection. Keep the owner password out of migration history and
   deployment settings. For IPv4 use the
   project's session pooler with the custom login name in `role.project_ref` form.
   Verify the certificate and hostname from each host. If Node needs the Supabase
   root certificate, add the certificate from the project dashboard to the
   host's trust store. Verify each login can access only its own state.
4. Deploy the app preview and redeploy the Vercel bridge with preview-scoped
   secrets. Confirm discovery and both public key sets are readable at the stable
   alias without a hosting login. Check the intended host's logs for accidental
   exposure of authentication queries or bodies.
5. Register the exact Supabase and app callbacks and create the email-optional
   provider after the bridge is reachable. Disable other preview providers and
   manual linking while keeping Certified signup enabled. Set the authorization
   parameter `prompt=login` so a new Weave sign-in reaches Certified even when the
   bridge still has a session. Verify this on the hosted provider. Enable app sign-in
   after readiness and external discovery and key checks pass.
6. Create a fresh Certified identity in the browser, save two synthetic initiatives,
   record account/initiative identifiers and revisions privately, then sign out.
   Revoke the old session, sign in again and explicitly load both saved documents.
   Compare identifiers, revisions and content; check a second browser and another
   identity's denied access. Repeat after a bridge redeployment without new keys.
   Check that email remains absent and no extra Weave credentials are requested.

No production credentials or real initiative content belong in this preview. Its
Free Supabase project may pause after inactivity; retain it through the testing
period and export synthetic evidence before any explicitly authorized teardown.
Hosted signup, re-entry, isolation and restart results remain unverified.

Sources: [Supabase custom providers](https://supabase.com/docs/guides/auth/custom-oauth-providers),
[Vercel Node servers](https://vercel.com/changelog/deploy-node-servers-with-zero-configuration)
and [Vercel forwarding headers](https://vercel.com/docs/headers/request-headers).

The maintained OIDC provider uses native Node request/response objects. The bridge
has a Vercel Node entry and a standalone process entry, `src/certified-server.ts`.
The standalone listener defaults to loopback behind trusted HTTPS ingress.

Ingress must preserve the configured Host and overwrite `X-Forwarded-Proto` with
`https`; it must discard caller-supplied forwarding headers, enforce request/rate
limits and disable URL/query/body logging on authentication routes. No initiative
content passes through this process. OAuth callbacks and token exchange are protocol
endpoints; the existing same-origin JSON rule still applies to private app writes.

Only the registered Supabase relying party and `openid` scope are allowed. Certified
uses the AT `atproto` scope. After the AT client validates the session, the bridge
checks issuer and DID again, issues subject-only identity claims and deletes its
stored AT session. No persistent PDS write permission or email access is requested.

Account switches use the OIDC provider's logout and resume flow. Grant revocation
indexes only the provider's token models. A pending interaction may reference the
old grant, but must survive its revocation so the new identity can finish. This
does not retain the old tokens or change the new account's subject.

The OIDC session/grant expires after one hour. Provider consent for this fixed
identity-only relying party is completed by the bridge after Certified authorization.

## Durable state

`supabase/candidates/certified-bridge.sql` is a candidate for the website migration
owner, not an applied production migration. It creates a private `weave_auth` schema,
enables RLS and grants only the bridge runtime role access. It grants that role no
access to initiative or Auth user tables. Use a dedicated LOGIN that inherits
`weave_auth_runtime`; do not use a database owner, BYPASSRLS role or service-role key.
The production entry refuses a role that can provision signing settings.

Records are encrypted with AES-256-GCM. Issuer, record namespace and key hash are
authenticated as associated data. Identifiers and secondary indexes use HMAC, with
a separate stable lookup key. Expiry uses the database clock. Take and consume are
atomic; consumed records cannot be revived by upsert. Grant revocation takes the
same transaction lock as grant writes and leaves a bounded tombstone rejecting late
writers. Advisory transaction locks also coordinate AT refresh between instances.
Nested store calls share their transaction through async context. SQL and network
operations have deadlines. Expired records are pruned every minute while running.

## Configuration and provisioning

Set these through the deployment's secret/configuration service, never a checked-in
file or chat. The scripts do not load `.env` files.

| Variable | Contract |
|---|---|
| `WEAVE_AUTH_ISSUER` | Fixed HTTPS origin. Changing it is not a key rotation and breaks identity continuity. |
| `WEAVE_AUTH_CLIENT_ID` | One registered Supabase OIDC client identifier. |
| `WEAVE_AUTH_CLIENT_SECRET` | At least 32 characters, shared with that relying party only. |
| `WEAVE_AUTH_REDIRECT_URI` | Exact HTTPS Supabase Auth callback. No wildcard redirect. |
| `WEAVE_AUTH_APP_ORIGIN` | Optional exact HTTPS Weave origin for sign-ins the bridge cannot finish. Defaults to `https://weave.regencommons.com`. |
| `WEAVE_AUTH_DATABASE_URL` | Dedicated restricted runtime connection. Remote connections require certificate-verified TLS; no SSL query override. |
| `WEAVE_DATABASE_CA_PEM` | Supabase's published database CA in PEM format. Set it on both Vercel preview projects so Node can verify the pooler's certificate and hostname. |
| `WEAVE_AUTH_ENCRYPTION_KEYS` | Secret JSON: `active` wrapping-key ID, `keys` mapping IDs to 32-byte base64url keys, and a separate 32-byte base64url `lookup` key. |
| `WEAVE_AUTH_PORT` | Loopback listener, default 4531. |
| `WEAVE_AUTH_INGRESS` | Defaults to `loopback`. Set to `render` only behind Render's HTTPS load balancer. |
| `PORT` | Required platform-assigned listener port in Render mode. |

Generate wrapping/lookup secrets with the secret manager and retain recovery copies.
The database stores only encrypted signing material. On an authorized environment,
apply the reviewed schema and create the restricted login. In a separate operator
process with an owner connection and the same wrapping secrets, provision once:

```sh
bun run --filter @weave/api auth:keys provision
```

Provisioning is insert-only and refuses to overwrite existing keys. Restore the
runtime connection before starting the bridge:

```sh
bun run --filter @weave/api auth:bridge
```

Startup fails if keys are absent, corrupt, encrypted under missing secrets, or bound
to another issuer. It never generates replacement keys. Do not configure hosted
Supabase or enable deployed sign-in until the issuer has passed preview verification.

## App callback and private access

The website migration owner must review `supabase/candidates/certified-private-access.sql`
after the existing private-saving migration. It replaces Weave's access predicate:
only the stored `custom:certified` identity with a validated issuer/DID subject can
access private commands. Confirmed email and editable user metadata grant nothing.
The predicate also checks JWT expiry, the actual nonanonymous and unbanned user,
and the current, unexpired Supabase session. Existing RLS and save-command ownership,
revision and idempotency checks remain authoritative. No saved row is reassigned.

Configure Supabase's custom OIDC provider as `custom:certified`, with the bridge's
fixed HTTPS issuer/client credentials, `email_optional: true`, `scopes: ["openid"]`,
PKCE enabled and nonce checks enabled. Register exactly the app's `/api/sign-in`
callback. The app adds a random state query; verify its preservation in preview.
Keep website/steward providers unchanged. These settings are an operator release
step, not an automatic part of starting this application.

Server-only app configuration:

| Variable | Contract |
|---|---|
| `WEAVE_ACCOUNTS_ENABLED` | `true` only for a configured, validated environment. |
| `WEAVE_APP_ORIGIN` | Exact HTTPS app origin, without a trailing slash. |
| `WEAVE_SUPABASE_URL` | Exact HTTPS Supabase origin. |
| `WEAVE_SUPABASE_PUBLISHABLE_KEY` | Publishable key, never a service-role/secret key. |
| `WEAVE_SIGN_IN_DATABASE_URL` | Separate LOGIN inheriting only `weave_app_auth_runtime`. Remote TLS verifies certificates. |
| `WEAVE_SIGN_IN_ENCRYPTION_KEYS` | Same JSON format as bridge wrapping keys, with independent secrets bound to the app origin. |
| `WEAVE_CERTIFIED_BRIDGE_ORIGIN` | Optional exact HTTPS origin of the identity bridge, used only to wake it before a sign-in. Production (`https://weave.regencommons.com`) defaults to `https://auth.regencommons.com`; any other Weave wakes no bridge unless this names one. A value that is not an exact HTTPS origin wakes none and changes nothing else. |

The app role can only insert, read and delete its encrypted `app_signins` records.
It cannot access bridge tokens/keys, Auth users or initiatives. The store refuses
privileged credentials. Ten-minute browser-bound state and a PKCE verifier survive
server replacement; a single atomic delete consumes the attempt. Starting again
invalidates the previous browser attempt. Expired attempts are pruned on each start.
Before redirecting, the browser waits for device persistence and checks for edits
made while the request was in flight. A storage failure leaves the tab open.

The callback exchanges the code server-side, checks the authoritative access rule,
and sets two host-only Secure HttpOnly SameSite=Strict cookies: the access token, for at most one
hour, and Supabase's refresh token, which lets `/api/account` renew the access token. A browser stays
signed in for up to 30 days from sign-in (`SESSION_CAP_SECONDS`) and no longer than 14 days without use
(`RENEWAL_SECONDS`); past the cap Weave revokes the session. The callback never writes or loads a draft. The temporary state
cookie uses SameSite=Lax so it can return from Certified. Invalid, missing, expired
or replayed state cannot establish a session. Failures return fixed messages without
provider details. Supabase receives only the publishable key and the person's JWT
for subsequent account commands. Private responses are not cached by the PWA.

Supabase Auth keeps its OAuth flow state for 300 seconds after `/authorize`. A later
return to its callback goes to the shared project's Site URL, not to Weave. From 280
seconds after the authorization request, or when its browser state or interaction has
expired, the bridge reads no Certified identity and redirects to Weave's
`/api/sign-in?error=sign_in_expired` instead of to Supabase. That return carries no
callback state, so it cannot establish a session. Weave consumes the attempt bound to
the browser and returns to its task with `account=expired`, or to Settings when the
attempt has gone. Supabase's own `flow_state_expired` at the code exchange reports the
same result. The person sees a fixed message and signs in again; the device draft is
untouched. Callback results are `signed-in`, `cancelled`, `expired` and `failed`.

This normally keeps people off the Site URL; it is not a guarantee. These paths can
still reach it:

- A completion just before the deadline whose remaining redirects (resume, consent and
  Supabase's callback) take longer than the 20-second margin, for example on a bridge
  cold start.
- A Supabase callback error raised before Supabase loads `redirect_to`, such as
  `flow_state_already_used` when a callback address is replayed.
- A manual replay of the bridge's `/auth` request with the same Supabase state. It
  starts a new interaction with a fresh 280 seconds while Supabase's flow keeps its
  original start.

Each expiry is logged as a `sign_in_expired` event with a `reason` from a fixed list:
`cookie_missing`, `state_gone`, `deadline`, `interaction_gone` or `principal_changed`.
No identifier is logged.

The bridge has one recovery origin, `WEAVE_AUTH_APP_ORIGIN`, which defaults to
production `https://weave.regencommons.com`. A preview Weave that shares the bridge
therefore sends its expired attempts to production `/settings?account=expired`, where
there is no attempt to recover. A non-production bridge that omits the setting also
targets production. `auth:check` prints the configured origin as
`certified_bridge_recovery_origin=` after `certified_bridge_ready`.

For disposable loopback tests only, `WEAVE_LOCAL_AUTH=true` permits local HTTP and
non-Secure cookies. It is refused when `VERCEL` is present or `NODE_ENV=production`.
The bridge's test-only loopback callback option still enforces HTTPS ingress and
Secure cookies when its own issuer is HTTPS. Neither exception belongs in a release.

### Warm start

A sign-in that met cold functions took about 6.3 seconds from the press to Certified's page, against
1.5 seconds warm (production, 22 November 2026): 0.8 seconds in `/api/sign-in` and 4.7 seconds in the
bridge's first redirects, where it loads its libraries, opens its database and reads its keys. So a page
that shows Sign In to someone signed out first posts `{"warm": true}` to `/api/sign-in`. The handler
applies the same origin and JSON rules as a start, runs the sign-in store's one-time role check for that
function instance, and asks the bridge's `/warm` address once, with an eight-second limit, at
most once in 30 seconds for each instance. The database connection it opens closes after ten idle seconds,
so the gain is the warm function, the finished role check and the woken bridge, not a held connection. It stores no attempt, sets no cookie, sends nothing of the person's to the bridge and
answers `{"warm": true}` whether or not either step worked. A start wakes the bridge the same way without
waiting for it. Sign-in works the same when the warm request is blocked or fails.

### Straight to the bridge

A start used to send the browser to Supabase's `/auth/v1/authorize`, whose only answer is a redirect to the
bridge's `/auth`. That hop cost 330 to 790 ms of the press (production, 24 November 2026), while Supabase
itself took 120 to 170 ms. The answer sets no sign-in cookie, only Cloudflare's `__cf_bm`: Supabase keeps
the flow under the state in its redirect and the PKCE challenge Weave sent. So `/api/sign-in` now asks for
that URL itself (`sign-in-direct.ts`), at the same time as it stores the attempt, and sends the browser
straight to the bridge.

The answer is used only when it is a 302 or 303 to the configured bridge's HTTPS `/auth` with exactly one
`redirect_to`, equal to this attempt's callback and state, one `redirect_uri` equal to Supabase's own
callback, `response_type=code`, and one `client_id` and `state`. The request sends no cookie and nothing
of the browser's, and nothing from the answer reaches the browser. Anything else (a Cloudflare challenge,
an error, a refusal, another return address, or no answer within 450 ms) returns Supabase's own URL, as
before. After two such starts in a row, that instance sends browsers to Supabase themselves for a minute,
so a slow Supabase costs two starts their wait, not every start. One slow call alone does not pause it:
on 24 November 2026 a new instance's first call took 359 to 421 ms, and with a pause after one failure a
single call past the limit sent the next minute of presses through the browser's Supabase hop.

The sign-in warm-up (`{"warm": true}`) also opens the instance's connection to Supabase, with
`GET /auth/v1/health` and the publishable key. It sends no cookie, no body and nothing of any person's,
starts no flow, and its answer is not read. One instance asks at most once in three seconds, with a
two-second limit. A start already under way when a pause begins does not extend it or count toward the
next. Node keeps an idle connection only a few seconds, so this helps most when a pointer or
the keyboard reaches Sign In a moment before the press. The attempt cookie, its stored state, the PKCE verifier and the callback's checks are unchanged.
`Server-Timing` reads `supabase;desc=direct` or `supabase;desc=fallback`. A Weave without a bridge
asks nothing.

### Readying Certified

Warm, the bridge's `/interaction` step still took about a second, and 1.5 seconds after a quiet spell
(production, 24 November 2026). It made four requests to Certified one after another: protected-resource
metadata, authorization-server metadata, a pushed authorization request (PAR) refused with
`use_dpop_nonce`, and the PAR again. The SDK keeps metadata and nonces for 60 seconds, and the project
client began every attempt with empty caches.

`certified/oauth-prime.ts` gives each function instance one set of caches, shared by every client it
makes: metadata for five minutes (Certified serves it with `max-age=300`) and DPoP nonces for the SDK's 60
seconds (Certified accepts one for two to three). Its primer resolves the metadata through the SDK, so it
is validated as a sign-in validates it, and posts an empty form to Certified's PAR endpoint, which answers
400 with a fresh `DPoP-Nonce` before it looks up any client. It sends no client, state or credential,
only ever to Certified's own HTTPS PAR endpoint, never rejects, and makes no request when a nonce is
cached, and after a failure it waits 20 seconds before asking again, so no caller can make it ask at will.
A stale nonce costs what it always did: Certified answers `use_dpop_nonce` and the SDK retries once. A
start waits for readying at most 1.5 seconds; past that it goes on and its PAR fetches what it needs.

The bridge's `GET /warm` primes and answers 204, and its login step primes before the PAR, which costs
nothing when the warm-up got there first. The project consent start primes while the session is checked,
its warm request primes too, and its callback and restored sessions share the caches. Sign In asks again
when a pointer or keyboard reaches it 45 seconds after the last warm-up, so the nonce is fresh at the press.

The bridge, `/api/sign-in` and the consent function send `Server-Timing` with fixed labels only:
`runtime` (cold or warm), `prune`, `state`, `prime` (ready, primed, skipped or failed), `par`, `exchange`,
`actor` and `authorize`. `prime` reads `late` when a start stopped waiting for it.

### One response for /auth

The bridge used to answer `/auth` with a redirect to `/interaction/:uid`, whose first step started the
Certified authorization: one more browser round trip, 250 to 450 ms of a press (production, 24 November
2026). Now oidc-provider finishes `/auth` exactly as before: it checks the client, return address,
response type and PKCE challenge, saves the interaction, sets its `_interaction` and
`_interaction_resume` cookies and redirects to `/interaction/:uid`. Then a post-middleware loads that
interaction as stored (its issue time anchors the 280-second deadline), and for a login interaction of
the bridge's own client without an email hint, it runs the same first step `/interaction/:uid` runs and
replaces the redirect with Certified's address. Every cookie oidc-provider set stays on the response, and
the bridge's state cookie is set only once Certified's address is in hand. The way back is unchanged:
Certified returns to `/at/callback`, which sends the browser to `/interaction/:uid/complete` with those
cookies.

If the step fails before Certified is asked (reading the interaction or storing the binding), the
response keeps oidc-provider's redirect, so the browser takes the old two steps and `/interaction/:uid`
tries again and reports its own failure. If Certified itself fails, the failure is logged once and
answered as `/interaction/:uid` answered it (400 `sign_in_failed`), without asking Certified a second
time, and the unused binding is deleted. A start with an email hint always takes the two steps, so its
single-use hint is spent in one place. `Server-Timing` reads
`interaction;desc=joined`, `separate` or `failed`. The step needs a bridge deploy with
`deploy-bridge.sh --prod`.

The session checks behind `/api/account` also run together: `/auth/v1/user` beside the `account_access`
predicate, and the list beside both. The user's answer is still judged first, then the predicate, then
the list, so every outcome is the one the sequence gave. The database applies the access rule to the
list itself, and a list read for a session that is then refused is dropped. The cost is accepted: a
cookie Supabase refuses now reaches it as three requests where the sequence stopped at one, which is what
every valid session has always cost.

## Rotation and shutdown

An authorized operator can run `bun run --filter @weave/api auth:keys rotate` with
an owner connection. Rotation uses compare-and-swap under a row lock and prepends
new signing/cookie keys while retaining the previous ones. Reload all instances
together; do not overlap instances with different advertised key sets during new
sign-ins. Old public keys remain available for already-issued tokens. Stop/restart
preserves all persisted interaction, grant and session state.

At most three generations are retained; further rotation fails instead of silently
dropping usable keys. Automated retirement is not implemented. A reviewed operator
procedure must wait for the maximum outstanding token/cookie lifetime and cache
window before removing old generations. Encryption-key rotation must keep old
wrapping keys until persistent material has been rewrapped; the lookup key cannot
change without a separately reviewed index operation. Lost wrapping keys make the
database ciphertext unrecoverable.

SIGTERM/SIGINT stop the listener, cleanup timer and database pool. No user records
are deleted on shutdown. The candidate schema and settings remain intact.

## Readiness and operational events

On the bridge host, use the same configuration and restricted runtime credentials
as the running process:

```sh
bun run --filter @weave/api auth:check
```

The command exits 0 with `certified_bridge_ready` only after it validates the
restricted role, decrypts the stored signing material, writes and consumes a
temporary encrypted state record, and checks the loopback worker's discovery,
client metadata and both public signing-key sets. It removes the probe record and
closes its database connection. A probe interrupted before cleanup expires after
30 seconds. An old worker fails readiness after key rotation until it reloads the
new public keys. A running worker with unreadable keys or denied state writes also
fails, even if its public metadata still responds.

Failure exits 1 with only `certified_bridge_not_ready`. The command does not print
configuration, key IDs, database errors or response bodies. HTTP probes have a
three-second deadline and a 64 KB response limit; they do not follow redirects or
send credentials. It adds no public health endpoint and never reads initiatives
or Auth users. This host-local check does not prove external TLS/ingress, Certified
availability, cookie-key reload or the Supabase callback. Those need preview proof.

The process entry writes structured JSON events to stdout. Events contain only
`component`, a fixed `event` name and, for requests, a fixed route category, numeric
status, duration in milliseconds and an aborted flag. It emits one outcome per
request, including an aborted connection. Startup/shutdown, expired-state cleanup
and provider failures have separate event names. A broken output sink does not
change authentication. Library callers remain silent unless they supply an observer.
No event includes URLs, interaction IDs, headers, cookies, tokens, DIDs, email,
initiative data or raw errors. Keep dependency `DEBUG` logging disabled and ingress
request/query/body logging off; these events do not sanitize other log sources.

Before enabling hosted sign-in, wire `auth:check` into the host's health runner and
route readiness failures, `cleanup_failed`, `provider_error`, server-error request
rates and aborted requests to the selected monitoring service. Review alert
thresholds during preview. No alert destination or deployment is configured by this
implementation. Preserve the external HTTPS and full sign-in checks as separate
release evidence; a host-local readiness result cannot replace them.

## Validation

Run `bun run --filter @weave/api test`, `bun run --filter @weave/api typecheck` and
`bun run --filter @weave/api build`. The default test run skips database tests when
no explicit test URL is supplied. To exercise them, use a disposable Postgres 17
with database name `weave_bridge_test` on `127.0.0.1`, then set
`WEAVE_BRIDGE_TEST_DATABASE_URL` and run:

```sh
bun run --filter @weave/api test:auth-db
```

That suite recreates only `weave_auth` in the named disposable database and creates
synthetic restricted roles. It verifies encrypted persistence, expiry, concurrency,
revocation, role denial, key provisioning/rotation and a complete real OIDC exchange
across child-process restarts. Certified responses are synthetic and cannot fall
through to a live provider. This is fixture integration with real Postgres and the
real OIDC library, not a fresh live Certified signup or hosted Supabase proof.

Local validation on 6 November 2026 passed: 21 API tests with the disposable database
enabled (including five database/service integrations), API typecheck/build, 78 app
tests and app typecheck/build, the catalog build and 129 tests, frozen-lockfile
installation, guidance checks and `git diff --check`. The service-entry test uses
native HTTP to model a trusted ingress preserving Host; it verifies rejection of
missing HTTPS headers and privileged database credentials, then restart with the
same public keys. No browser or hosted environment was exercised in this slice.

The next slice adds five real local Supabase tests in `certified-access.test.ts`.
Set `WEAVE_PRIVATE_TEST_DATABASE_URL` only to a disposable loopback Supabase database
whose database comment is `weave-certified-disposable-test`, with the website's
private-saving migration and both candidates applied. Run the API test command.
For its Auth/REST test, also supply `WEAVE_PRIVATE_TEST_API_URL`,
`WEAVE_PRIVATE_TEST_PUBLISHABLE_KEY` and the disposable instance's
`WEAVE_PRIVATE_TEST_JWT_SECRET`; none belong in source control. Expose `weave` in the
local Data API and refresh its schema cache before testing. The suite rolls back or
removes its synthetic users/saves and removes its test login. It proves
Certified-only access, rejected email-only/forged/anonymous/banned/expired identities,
session revocation, owner isolation, save/retry/reload/revision behavior, encrypted
single-use callback state across connections and runtime privilege denial. It does
not reset a schema or operate on a hosted database. All five passed on 7 November,
including real Supabase Auth and REST calls through the app handlers using the
same email-free synthetic session for Save, retry and Load.

Final local checks on 7 November passed: all 82 app tests; 21 default API tests and
the ten database/service integrations in separate runs; both package builds and
typechecks; design checks and 20 design-system tests; frozen-lockfile installation;
guidance checks and `git diff --check`. The build retains its existing large-chunk
warning. Fixture browser proof in the ChatGPT in-app browser covered 360 px and
1280 px, light/dark themes, keyboard sign-in and Save/Load, page reload, reauthentication,
device backup creation, cancellation and Escape. It exposed and verified a fix for
return messages mounting after device storage finished loading.

Real Certified browser proof passed on 7 November 2026. Proof class: local
Supabase; browser: ChatGPT in-app browser. The user signed in with an existing
Certified identity and approved identity-only consent through the temporary HTTPS
bridge. Weave returned signed in with its device draft unchanged and no saved
cards. Explicit Save created a private initiative; a full-page reload retained the
session and saved card, and explicit Load succeeded without another sign-in.
Settings showed the device backup created before Load.

A read-only database audit found one Auth user with no email, one trusted Certified
identity, one session, one private initiative owned by that user at revision 1 and
one save command. The synthetic device-only note was absent from the initiative
and stored save response. The temporary tunnel and bridge were then stopped. This
validates the implemented local callback and Save/Load flow, not hosted readiness
or fresh Certified signup in this build.

This disposable database now contains a real identity. Do not clear its signing
state to accommodate a different temporary issuer. Retesting needs issuer/key
continuity or a separate disposable environment.

The 7 November operational slice passed 28 default API tests and five disposable
Postgres/OIDC integrations. Coverage includes readiness after restart, rejection of
denied state writes, corrupt stored keys and stale advertised keys after rotation,
bounded HTTP probes, metadata drift, output privacy, aborted requests and a failing
log sink. The earlier real Certified browser proof was not repeated for this slice.

Remaining release gates: real Certified on the selected stable HTTPS issuer,
hosted Supabase and browser/PWA coverage, operational metrics/alerts and reviewed ingress,
key-retirement procedure, a second auth review and a preview deployment. No
production resources, DNS, migrations or shared website Auth settings are changed.

Dependencies approved for this build: `@atproto/oauth-client-node` 0.5.13,
`oidc-provider` 9.13.3, `postgres` 4.0.0 and development types
`@types/oidc-provider` 9.13.1. The older AT/Postgres pins preserve Bun's 72-hour
release-age guard. Sources: [AT OAuth](https://atproto.com/specs/oauth),
[OIDC provider](https://github.com/panva/node-oidc-provider),
[Postgres.js](https://github.com/porsager/postgres).


## Certified project backend preview

The project backend is opt-in with `WEAVE_PROJECTS_ENABLED=true` on an HTTPS
app origin. Keep the existing Certified-only account and Save/Load setup.
Apply the workspace and project OAuth candidates through the database
migration owner. Use the separate Weave Preview database for staging.

| Configuration | Purpose |
|---|---|
| `WEAVE_PROJECT_ACCESS_MODE` | Explicit `authenticated` permits any verified Certified identity to enter project flows. Omitted or `pilot` retains the two-account restriction. This only controls rollout eligibility; current project authority and workspace grants still apply. |
| `WEAVE_PROJECT_PILOT_DIDS` | Exactly two comma-separated Certified DIDs in pilot mode. Leave absent in authenticated mode; conflicting configuration fails closed. |
| `WEAVE_PROJECT_WORKSPACE_DATABASE_URL` | Dedicated login granted only `weave_workspace_runtime`. |
| `WEAVE_PROJECT_OAUTH_DATABASE_URL` | Separate login granted only `weave_project_oauth_runtime`. |
| `WEAVE_PROJECT_DATABASE_POOL_MODE` | Optional `supabase-transaction` selects port 6543 on the existing Supabase shared-pooler host for both project database clients. No credential or key changes. Leave absent for explicitly configured endpoints and local fixtures. Other values and incompatible hosts/ports fail closed. |
| `WEAVE_PROJECT_OAUTH_ENCRYPTION_KEYS`, `WEAVE_PROJECT_OAUTH_SIGNING_KEYS` | Dedicated state cipher and ES256 private JWK array for the project OAuth client. Provision separately from identity bridge keys. |
| `WEAVE_CERTIFIED_GROUP_ORIGIN`, `WEAVE_CERTIFIED_GROUP_PDS_ORIGIN` | Certified Group Service origin and the group's actual backing PDS. The PDS host determines the created group handle suffix. |
| `WEAVE_CERTIFIED_PROJECT_PDS_ORIGINS` | Optional comma-separated allowlist of additional project repository PDS origins. |
| `WEAVE_SUPPORT_GROUP_LIFECYCLE_VERIFIED` | Defaults to off. Set `true` only after the selected CGS and backing PDS prove scoped group create, read-back and conditional deletion. The adapter blocks both group writes while off. |

### Serverless project database connections

Each warm function keeps a separate project OAuth and workspace client. Each client
uses one connection, one query in flight and no prepared statements. Supabase's
shared transaction pooler does not support query pipelining; `max_pipeline: 1`
serializes ordinary queries without disabling the driver's transaction support.
For Vercel, enable the
transaction-pooler option only after confirming that the configured host is the
project's shared Supabase pooler. This changes the connection mode in memory while
preserving the write-only database credentials and certificate validation. The
existing identity bridge and its keys are separate and are not changed by this
option.

Supabase recommends [transaction pooling for serverless functions](https://supabase.com/docs/guides/database/connecting-to-postgres).
The application's one-connection limit applies per warm function, not globally.
Keep the runtime roles' connection limits and monitor SQLSTATE `53300`; budget
server-side pools across roles and the shared website before changing any limits.
Do not raise the shared project's pool size as a shortcut.

Project OAuth locks use the same hashed transaction-scoped advisory lock inside
`sql.begin`, acquired with a nonblocking try. A busy attempt ends its transaction
before bounded backoff; only that busy result retries. Protected callbacks, token
refreshes, writes and uncertain commits are never replayed. Caller cancellation
bounds waiting and ordinary upstream calls; critical refresh settlement has its
own bounded budget below. Rotated state commits before an upstream error is
surfaced.

The pinned SDK's `requestLock` owns session read/refresh/store coordination.
Ordinary Certified RPCs run after that short lock is released; they do not hold a
database transaction while waiting for a remote response. Every SDK lock entry
rechecks the same actor, Weave session, action and grant expiry. Invalidation
outside the SDK lock reacquires it and compares the captured token/key/expiry
version, so a late invalid-token reply cannot delete a newer grant.

Once a refresh token is dispatched, caller cancellation cannot interrupt its
settlement. One independent five-second transport budget covers the refresh and
any DPoP nonce retry. The transaction is checked immediately before dispatch and
has a transaction-local ten-second idle timeout. An uncertain exchange without a
stored rotation withdraws that project grant rather than reusing a possibly
consumed token; the account and saved initiatives remain available.

The HTTP project and matching boundaries close the request and await registered
SDK lock/refresh/state settlements before returning. Inner provider deadlines
still bound ordinary or uncooperative adapters. Closed requests cannot start new
SDK critical work; an already-started refresh may finish token persistence and
transaction cleanup. Function execution must allow that bounded cleanup budget.

Project clients cap their local connection queue at ten seconds. Cancellation
while queued is observed when a lease arrives or that queue ceiling rejects;
it is not immediate cancellation or a strict ten-second whole-request deadline.
An expired queued attempt cannot start protected work. Work already started must
settle so token rotation and transaction cleanup are preserved.

The loopback-only `WEAVE_PROJECT_LOCK_TEST_DATABASE_URL` regression uses the
dedicated `weave_project_lock_test` database. It checks contention across clients,
exclusive committed revisions, unrelated grants, cancellation before acquisition,
queue removal, no callback replay and rollback. It never contacts Certified.

Workspace commands establish and restore their request context within each SQL
call. Neither relies on session state surviving between transactions. Local
PostgreSQL tests prove the worker connection bound and the existing transaction
behavior; they do not prove hosted Supavisor capacity or cold-start behavior.
Retest concurrent workspace loading, sharing, edits and callbacks on the approved
hosted release before accepting this rollout. Removing the option restores the
configured endpoint; reverting the release does not remove saved work or keys.

The client metadata, public keys and callback are served at
`/api/certified-project-client`, `/api/certified-project-jwks` and
`/api/certified-project-callback`. Project access uses granular RPC scopes.
Group registration and the signed-in person's group membership list go
through the PDS service proxy. Group-scoped reads and writes use one-use
service tokens. Prove both paths with the selected Certified environment
before enabling project writes.

A grant is bound to one Weave session and one action. The grant for `membership`, which only reads
the signed-in person's own group memberships, lasts 30 days from the consent, which is as long as a
session can last (`grantLifetime` in `certified-project-auth.ts`; the user's choice, 22 November 2026,
DL-137). It cannot be used from another session, so it is unusable after sign-out or a revoked session,
and a new sign-in asks Certified again.

Signing out deletes that session's grants before the session is revoked (`forget` in
`certified-project-auth.ts`, called from `/api/account`'s `sign_out`, which loads the project runtime
only then). That removes the stored tokens together with the DPoP key they are bound to, so nobody can
use them afterwards; Weave does not also call Certified's revocation endpoint. Each removal waits behind
a token refresh that may be under way, so a rotation cannot write the grant back. An unfinished consent receipt named by
the browser's consent cookie is removed first, so it cannot become a grant meanwhile. The step has five
seconds and can never stop or fail a sign-out. It runs before the revocation, so a sign-out that Supabase
could not confirm (`sign_out_unconfirmed`) leaves the person signed in without project access, and the
next project request asks Certified again. With the project database unreachable, a sign-out waits out
those five seconds. When it could not run, or a session ended without a
sign-out because it lapsed or was revoked, the grant stays in `weave_project_oauth.records`, encrypted
and unusable, until its expiry. Expired rows go when the daily job in
`supabase/candidates/weave-project-oauth-pruning.sql` runs. The user chose pg_cron for this on
23 November 2026, and the job was applied to the shared Platform project (`ztygpuzldujfsqrubxic`) the
same day, at the user's request, by the session coordinating this work: pg_cron 1.6.4, job
`weave-project-oauth-prune`, daily at 03:17 UTC, scheduled as `postgres`, which owns the table and so is
not held back by its row-level security. It was run as plain SQL and is not yet recorded in the
website's migration folder, which owns Platform's migration history. Any other database, the isolated
Weave Preview project included, has no such job until the candidate is applied there.
Every other grant can write to Certified and still ends within the hour. The store refuses to keep a
grant longer than its action allows, and a stored grant that claims a longer life is refused when read.

Weave's own team commands (saving to a team workspace, invitations, workspace setup) check current group
membership through this read grant. They used to stop after an hour until the person consented again;
they now keep working for the session. Whoever holds a person's Weave session can therefore use those
commands for as long as it lasts, as they already can save, load and delete that person's private cards.

Every sign-in except one that began at Save goes on to the `membership` consent without another
press (the user's choice, 25 November 2026, DL-137; until then only Your Initiatives did). The app
keeps a note for the tab before leaving, holding its limit and the page the sign-in left from. It
reads the note once as its code loads on the callback's return, acts on it only on that page, waits
for the session check and the device store, and then starts consent exactly as the Allow button does
(`initiative/consent-chain.ts`, mounted once in `App.tsx`). The trip is made at most once for a page
load and is dropped if it cannot start within 20 seconds or the person has gone to another page. The
receipt is finished the same way. The consent task records that page (`returnTo`, a known Weave route
other than Your Initiatives), so a granted or declined consent returns there; one that could not be
confirmed goes to Your Initiatives with its notice. A sign-in from Save leaves no note and clears an
earlier one, so it returns to its Save dialog. This means everyone who signs in is asked for the read
grant, and Weave stores it for each session that allows it.

The `membership` request does not send `prompt=consent` (`consentPrompt` in `certified-project-auth.ts`;
the user's choice, 25 November 2026, DL-137). The AT Protocol OAuth spec lets an authorization server
approve a confidential client without a screen when the person already approved the same scopes for
it, so Certified may skip its screen on a later sign-in. Whether Certified does is unverified. Every
action that can write still sends `prompt=consent`, so Certified shows its screen each time. A read
approved without a screen passes the same checks as any other: the issuer, the signed-in DID and the
exact requested scope, then the browser-bound, session-bound receipt.

The app finishes the one-use, session-bound project receipt before mounting its
project loaders. React effect replay shares the same finish request. A missing,
expired or unreadable browser task returns to Your Initiatives with a recovery
message and leaves the unknown receipt inactive. Consent never resumes a write
automatically. Local tests cover identity and replay checks; PostgreSQL tests cover
durable receipt consumption. The browser timing proof uses synthetic services
and still needs hosted QA.

The bridge and project consent currently pin the existing production
Certified identity issuer. The official Certified staging PDS uses a
different issuer and accounts. A proof using staging-only Certified
identities requires a separate stage-bound identity configuration and
the confirmed backing group PDS. Verify the supported handle resolution
response and public project read-back on the same environment.
[Certified service environments](https://docs.hypercerts.org/reference/services#running-services)

The isolated Weave Preview database has the project OAuth and workspace
migrations. A rollback-only PostgreSQL 17.11 proof used synthetic Certified
membership evidence to verify setup approval, explicit grants, suspension,
create checkpoints and private-save preservation. A separate query confirmed
that the fixture left no workspace or OAuth records. This proof covers the
database boundary. Real Certified browser consent and upstream writes remain
a separate staging check.

For staged acceptance, use two disposable Certified identities. The first
creates a group and a project, then verifies the same URI and workspace on
retry. The second requests setup on an existing group project or receives
an explicit grant, and can read the workspace link only after verification.
Exercise removal, rejected consent, and a lost response. Check that both
private saves and the workspace's canonical link keep their IDs. Report
database fixtures separately from a real Certified browser and write proof.


### Local team saving and workspace matching

A group project keeps its shared team draft here (D48, revised 28 November 2026):
teammates with a Weave grant read it, and editors and admins save it and publish
from it. Apply the local `weave-team-content.sql` candidate after the matching and
project workspace migrations. `POST /api/projects` accepts `team_load` with a
`workspaceId`, or `team_save` with the same ID, `expectedRevision`,
`requestId`, and checked `document`. Use revision zero for the first save.
Load returns `saved` and the current `accessRole` (`viewer`, `editor` or
`admin`). An empty workspace has `saved: null`. Both commands use the existing
Certified session and require current group membership and a Weave grant.
Use the `membership` consent action if the session has not granted it.

The migration closes the old direct matching RPC path for browser sessions.
Sharing for matching ended in step 5 of the
[removal plan](../../docs/platform/08-accounts-and-saving.md#retiring-private-saves-and-weave-only-sharing);
workspace matching is now `listing_search` on the project's own published
listings, for members of its workspace. The disposable
`project-workspaces-postgres.test.ts` suite uses a loopback database named
`weave_workspace_test` and the checked-in account baseline from the website
repository. It tests workspace and matching permissions with synthetic
Certified authority.

### Local public evidence for private suggestions

Apply `weave-public-evidence-snapshot.sql` after the project index and team
content candidates. `POST /api/projects` with action `public_evidence` and a
`workspaceId` verifies the linked project and workspace access. It returns
public passages, index coverage and a short expiry. The client ranks private
needs and offers in a browser worker. Open `/workspaces/<workspaceId>`
using the ID from a linked group project result. The page loads the team's
saved document and access role with `team_load`. Editors and admins can
add or change needs and offers through `team_save`. Each save retains its
request ID when retried after a lost response. A revision conflict keeps
the form available for copying.

The page reuses the matching review for selected entries. Saving alone
keeps new entries private. Editing a shared entry removes its eligibility
until an editor reviews and shares it again. Withdraw uses the reviewed
entry identity and current version. Viewers can read documents, suggestions
and shared results. The API and database reject their save, review, share,
withdraw and lead changes.

The page uses open entries in the same `CertifiedSuggestions` component.
It keeps the team document in memory and requests Certified membership
consent when the session needs it.
Both commands stay behind the existing project pilot gate.

Use `WEAVE_WORKSPACE_TEST_PROJECT_INDEX=1` with the disposable workspace
database suite to check the actual index schema. The database needs pgvector.
The new two-workspace regression covers private saves, selected sharing,
edit invalidation, a fresh review, withdrawal and viewer write denial.
Its database rerun is deferred at the user's request after the current
Codex session could not access the local Docker socket. The local HTTP
fixture regression and browser editor/viewer checks passed. Keep those results distinct from
PostgreSQL and live Certified proof.

### Local support publication candidate

Public support publication uses separate `support_review`, `support_publish`,
`support_withdraw`, `support_reconcile` and `support_state` commands on
`POST /api/projects`. Private Save and Share for matching remain independent.
The [draft support Lexicon and lifecycle](lexicons/README.md) describe the public
record and its validation boundaries. Keep project actions disabled for production;
the local synthetic proof does not establish live Certified write permission.

The migration owner must apply these candidates in order after the existing
private-account and Certified private-access baseline: `weave-matching.sql`,
`weave-project-workspaces.sql`, `weave-team-content.sql`, then
`weave-support-publication.sql`. Project OAuth uses its separate
`weave-project-oauth.sql` candidate and login. The new publication candidate has
not been applied by this change. Release its API and schema together.

Review returns the exact public record, destination DID, audience `public-atproto`,
saved revision, entry revision and review expiry. Publish requires that review ID,
a stable request ID, audience `public-atproto` and `confirmPublic: true`. An
`expiresAt: null` review creates an undated listing by omitting its public expiry;
the ten-minute review lifetime still applies. `updatedAt` advances on every reviewed
publication so an identical replacement receives a different CID.

The current workspace editor and Certified authority must both permit the action.
The separate `publish-support` and `withdraw-support` consent actions request group
create/delete RPC scopes and personal collection-limited create/delete scopes.
Personal writes require the repository owner. Certified checks group membership
and record author permissions during each group write. The runtime defaults
`WEAVE_SUPPORT_GROUP_LIFECYCLE_VERIFIED` to off. Primary source inspection shows
that the current CGS delete handler forwards its input, but the selected hosted
service must prove `swapRecord` before group creation or deletion is enabled.

The SQL transaction queues withdrawal when published fields change or an entry
closes or is removed. Confirmed parent-project deletion or unlisting also queues
withdrawal and invalidates old matching reviews. Temporary verification failures
leave the existing state intact. The old reviewed public record remains attached
to the request; replacement details stay private until explicitly republished.

Only one durable create claim may send an operation. A retry first reads its stable
AT URI. It can confirm the expected content and CID, or retain a pending result.
A definitive authorization rejection releases the claim for a later authorized
retry. A never-observed uncertain create remains pending and is not resent; absence
cannot prove that an old request will not arrive later. Conditional delete includes
the expected CID and is confirmed only after public read-back returns absence.
Current authority can resolve a queued withdrawal even while its parent is paused.

An external `RecordNotFound` changes only public publication state. It preserves
the private entry and any eligible Weave share. An externally changed or terminal
record reports a conflict, since inactive status alone does not prove removal of
its public details. Previously public copies may persist in independent readers.
Publication history is paginated in stable `kind`, `entryId` order: `support_state`
returns at most 100 rows and `nextCursor: string | null`. Pass that cursor with the
same workspace to load older requests, including deleted-entry withdrawals.

`support-publication.test.ts` uses synthetic personal and group repositories and a
standalone public reader that discovers one need and one offer through public
`listRecords` and `getRecord`. It checks consent denial, author restrictions, lost
responses, a single concurrent create claim, conditional deletion and read-back.
The separate `support-publication-postgres.test.ts` suite requires a disposable
loopback database named `weave_support_test`, supplied through
`WEAVE_SUPPORT_TEST_DATABASE_URL`, plus the private-account baseline path in
`WEAVE_SUPPORT_TEST_BASELINE`. It covers revisions, grants, transactional withdrawal
triggers and stale operations. That suite remains unexecuted here because this
session has neither a local PostgreSQL server nor access to the Docker daemon.
Hosted personal/group consent, write and independent read-back remain pilot gates.

### Local saved-card deletion

Retired in the app and API (DL-155, step 7): `POST /api/account` with action `delete` is now refused
with `private_saves_retired` before the session is read, and
`supabase/candidates/weave-retire-private-data.sql` drops `weave.delete_initiative`. What follows
describes the database command as it stands until that migration.

`POST /api/account` with action `delete` removed one personal saved card. The
body is exactly `{action, id, expectedRevision, requestId}`, with the same
same-origin, JSON and 64 KB guards as Save. It calls `weave.delete_initiative`
with the person's own token. Keep the request ID for retries: a retry returns
the first result, `{id, deleted: true, revision, removed: [id], kept}`, where `kept` counts the
account's remaining personal cards.

Apply `supabase/candidates/weave-initiative-deletion.sql` last, after
`weave-open-ended-sharing.sql`. It refuses to install before team content,
matching vectors and support publication. Then apply
`weave-initiative-deletion-stale-references.sql`, which replaces the command. The command
checks the owner, the exact ID and the revision before it removes anything. It then
removes the card, its needs and offers (any still shared for matching stop being shared),
that owner's saved and dismissed partners, query vectors, save and matching receipts, any
expired matching review, and a project setup that finished or was marked `group_rejected`,
and keeps a tombstone so the ID never returns. A setup is marked `group_rejected` after a
refused registration, a timeout or a server error, so a group may exist on Certified under
the setup's handle; deleting the card removes that record of the handle. A first save of a removed ID
fails with `initiative_deleted`, and the app then saves the words as a new card; an
old revision is not found. These cases are refused, with the stable code:

| Case | Code |
|---|---|
| No session | `sign_in_required` |
| Another owner's card, a team document, a removed card | `not_found` |
| A different revision | `save_conflict` |
| A project link, a project setup still under way, an open matching review, a support listing, review or request, or another account's save or matching receipt | `initiative_referenced` |

`initiative-deletion-postgres.test.ts` needs a disposable loopback database
named `weave_deletion_test` in `WEAVE_DELETION_TEST_DATABASE_URL`. It also needs the
private-account baseline in `WEAVE_DELETION_TEST_BASELINE`. pgvector must be
available for the matching vectors candidate. The suite applies every candidate in
the website's migration order. It asserts the exact set of foreign keys and
triggers on initiatives, needs and offers, so a new reference fails until deletion
handles it. It also proves owner and revision binding, unchanged unrelated rows,
retries, a create racing a deletion and direct table denial. The tombstone check
relies on READ COMMITTED, the default for PostgREST and the API's transactions.
Under REPEATABLE READ, a review probe found that a stale create racing a deletion
fails with a serialization error (40001) rather than `initiative_deleted`.

### Local public initiative response

`GET /api/public-initiative?uri=<project AT URI>` answers one public initiative for
signed-out visitors (DL-149). The only accepted parameter is a `uri` in the public
project shape (`did:plc`, `org.hypercerts.collection`, a timestamp record key). The
project must be one the public list shows; otherwise the answer is 404 `not_found`.
It returns the project's passages, kinds of work and of group, publisher, place and
publisher links, plus `needs` and `offers`: only listings whose publication Weave
confirmed by read-back, still open, not expired and naming exactly that project.
Every listing is checked again in the handler. Every answer is `Cache-Control:
no-store`. While the public list is off the answer is `{ "status": "off" }`.

Publisher links are read live from the organization record through the Certified
read boundary, and need `WEAVE_CERTIFIED_GROUP_ORIGIN` and
`WEAVE_CERTIFIED_GROUP_PDS_ORIGIN`; without them, or on any failure, the list is
empty. If the organization record cannot be read, nothing live is shown, because the
publisher may have gone unlisted.

The same read gives the page its detail (DL-159, DL-161), within two seconds: the
project's whole text, up to three of its own activities with their long
description, dates, contributors and rights, and the publisher's own words. Rights
and contributor profiles sit in other repositories and are read only from a server
in `WEAVE_CERTIFIED_PROJECT_PDS_ORIGINS`; one elsewhere is left out.

`GET /api/public-initiative?uri=<project AT URI>&image=<slot>` serves one picture:
`banner`, or `work/<activity record key>`. Weave reads the blob the project's own
record names for that slot with `com.atproto.sync.getBlob`, up to 4 MiB, and
passes it on only if its bytes are a JPEG, PNG or WebP picture. An address never
names a blob, a picture named by a web address is not fetched, and a project the
public list does not show has none. A browser may keep a picture for an hour; no
shared cache keeps it. Avatars, logos and profile pictures are not read.

Apply `supabase/candidates/weave-public-support-listings.sql` after the project
index and support publication candidates, and after the website's
organization-description migration. It adds one security-definer function,
`private.weave_public_support_listings(text)`, executable only by
`weave_index_job`, and changes no table, trigger or other function. No hosted
migration is implied. The disposable `public-support-listings-postgres.test.ts`
suite needs a loopback database named `weave_public_listings_test` in
`WEAVE_PUBLIC_LISTINGS_TEST_DATABASE_URL` and the private-account baseline in
`WEAVE_PUBLIC_LISTINGS_TEST_BASELINE`. It covers published, pending, withdrawing,
withdrawn, conflicting, expired, wrong-project, unrelated-project, matching-only and
private entries, the role grants, and the handler end to end as the index login.

### Serverless index database connections

The public list, the public initiative pages and their pictures, the daily index
refresh and `scripts/project-index.ts` all log in with `WEAVE_INDEX_DATABASE_URL`, so
they share that login's connection limit, which is 8. In session mode, Supabase's pooler
gives each client a database connection until the client leaves. Vercel suspends a
function between requests, and the driver's `idle_timeout` is a timer inside that
function, so it does not fire. The router function can hold two such clients, one for
the list and one for pages. On 19 December 2026 suspended functions held all eight
connections, Postgres refused new ones with SQLSTATE `53300`, and the list and the pages
answered 503 for about eight minutes.

| Configuration | Purpose |
|---|---|
| `WEAVE_INDEX_DATABASE_POOL_MODE` | Optional `supabase-transaction` selects port 6543 on the Supabase shared-pooler host already in `WEAVE_INDEX_DATABASE_URL`, for every use of the index login. The credential and the certificate check do not change. Any other value, host or port fails closed: the public endpoints answer 503 and the refresh logs `invalid_database_pool_mode` or `invalid_transaction_pooler`. Leave it absent for local databases. |

It uses the same rule as `WEAVE_PROJECT_DATABASE_POOL_MODE` (`src/database-pool-mode.ts`)
and is a separate setting, so either can be turned on or rolled back alone. The weekly
update's job has its own login and keeps its configured mode.

In transaction mode a function holds a database connection only while a transaction is
open, so one suspended between requests holds none. Vercel can also suspend a function in
the middle of a transaction, when a page has been answered before its read has ended.
What the index login runs is safe there:

- Each public read, and the role check at connect, is one read-only transaction. The
  message that opens it also sets its limits: 4 seconds for a statement, 4 seconds idle
  and 5 seconds in all. No later message is needed to free the connection, so a function
  suspended during a read gives it back within about five seconds. The exception is an
  answer too big for the buffers on the way: while Postgres is blocked sending it, no
  limit acts, and Supavisor's own limit on sending, 30 seconds in its 2.10.6 source, ends
  it. A 3 MB answer still fitted locally.
- The last limit, `transaction_timeout`, needs Postgres 17, which the hosted project
  runs. On an older server nothing that connects this way works: the public reads, the
  refresh, the weekly update's job and the operator script.
- The refresh uses single statements and short transactions guarded by the checkpoint's
  revision. It uses no session setting, temporary table, session lock or `LISTEN`. Its
  transactions have no limits of their own, because its function runs until they end.
- Statements are neither prepared nor pipelined.
- The role check reads the login's own role memberships, which are the same on every
  connection of that login.
- The `statement_timeout` and `lock_timeout` the connection asks for at startup take
  effect on a direct connection only. Supavisor drops them in both modes (read in its
  2.10.6 source), so the refresh runs under the login's own defaults, as it did before.

The limit still applies to transactions that run at the same moment. Supavisor opens
another connection when all of its own are busy, and at the limit it returns Postgres's
`53300` to the request that needed it. Postgres refuses before any statement runs, so
trying again does nothing twice, and no other error is tried again. How long a caller
waits depends on who is waiting (`VISITOR` and `JOB` in `src/project-index-db.ts`):

| Caller | To log in | For a connection, when all are in use |
|---|---|---|
| A public read | 5 seconds, then 503 | 2 seconds, then 503 |
| The daily refresh | 20 seconds | 20 seconds for each step |
| The weekly update's job | 20 seconds | Only while logging in |

Initiative answers stay `no-store`, so a withdrawn listing is gone from the next answer
(DL-149), and pictures stay out of shared caches (DL-161). There is no request limit on
these endpoints: a count kept in one function does not bound the number of functions, and
a count kept in the database would use the connections it is meant to protect.

Suspended functions still hold a client slot each in the pooler, and the router function
can hold two. The pooler accepts 200 clients on the Nano and Micro compute sizes and more
on larger ones ([Supabase's limits](https://supabase.com/docs/guides/platform/compute-and-disk#postgres-replication-slots-wal-senders-and-connections)).
Past that it refuses new clients with a different error, which is not tried again, and
the request answers 503.

To turn it on, at a quiet time and after the release that reads the setting is live in
production:

1. Confirm that the host in `WEAVE_INDEX_DATABASE_URL` is the project's shared pooler.
2. Set `WEAVE_INDEX_DATABASE_POOL_MODE=supabase-transaction` for Production on the Weave
   Vercel project, and redeploy. A setting reaches new deployments only.
3. Expect some 503s at first. The two modes have separate pools that share the login's
   limit. Functions from the earlier deployment keep their connections until Vercel
   retires them, and the pooler can keep each one about five minutes longer.
4. Open the public list and several initiative pages. They should answer 200.
5. Run the query below a few times. For the index login, the connections in all should
   stay at 8 or below and follow the reads running at once, not the number of functions.
   Several `idle` connections after a burst are normal for about five minutes. A
   connection that is `idle in transaction`, or `active`, with a `longest` well over
   five seconds is stuck; only the refresh, which runs once a day, may take longer.
6. Check that the Postgres log has no new `53300` once the earlier functions are gone, and
   that the next daily `project_index_refresh` log line says `"status":"complete"`.

```sql
select a.usename, a.application_name, a.state, count(*), max(now() - a.state_change) as longest
from pg_stat_activity a
join pg_roles login on login.rolname = a.usename
join pg_auth_members m on m.member = login.oid and m.inherit_option
join pg_roles job on job.oid = m.roleid and job.rolname = 'weave_index_job'
group by 1, 2, 3
order by 1, 2, 3;
```

Postgres makes whoever creates a role a member of it. `inherit_option` leaves that login
out unless it was also granted the job's rights; if another login still appears, read only
the index login's rows.

To roll back, remove the setting and redeploy. That restores session mode and its limit of
about eight warm clients, and the modes overlap in the same way: the transaction pool keeps
its connections for about five minutes after their last use, so some 503s can continue that
long. Do not raise the role's limit or the shared pool size instead.

`project-index-pool-postgres.test.ts` needs a loopback database named
`weave_index_pool_test`, on Postgres 17 with pgvector and trusted loopback logins, in
`WEAVE_INDEX_POOL_TEST_DATABASE_URL`. Through `src/test-data/pooler.ts`, a local stand-in
for Supavisor, it runs the refresh beside reads and through a burst, 24 warm functions, a
login at its limit, and functions suspended at each point of a read. Without the
stand-in it checks that both daily jobs outwait a full login. It is fixture proof: it
does not prove hosted Supavisor's behavior or capacity.

### Local personal project creation

On 25 November 2026 the user chose to put the whole draft on Certified.
`create_personal_project` on `POST /api/projects` creates a personal project in the
signed-in person's own repository from the draft's title, description and place.
The existing support publication commands then publish its needs and offers to it.
Group projects and the group `create` command are unchanged.

The `publish-initiative` consent action asks for the membership read and three
collection-limited create scopes: `repo:org.hypercerts.collection?action=create`,
`repo:app.certified.location?action=create` and
`repo:com.regencommons.weave.supportListing?action=create`. Like every write grant it
lasts an hour. It also satisfies the support listing create check, so the person sees
one Certified screen. It grants no delete; withdrawal still asks for
`withdraw-support`. The client metadata lists the two new scopes after the existing
ones, and the earlier actions ask for exactly the scopes they asked for before.

The body is exact:

```json
{ "action": "create_personal_project", "requestId": "<uuid>", "projectRkey": "<TID>",
  "locationRkey": "<TID>", "title": "…", "description": "…", "place": "…" }
```

`locationRkey` and `place` come together or not at all, and any other key is
rejected. The title is 1 to 80 graphemes and at most 800 bytes on one line, the
description at most 800 characters and may be empty, and the place 1 to 120
characters on one line. Surrounding space is trimmed, and runs of space in a place
become one. The answer is `{ "status": "created", "projectUri", "cid" }`.

The location record is an address written as text: `lpVersion` `1.0.0`, the CRS84
`srs`, `locationType` `address`, an `app.certified.location#string` location,
`createdAt`, and `name` when the place fits the lexicon's 100 graphemes for a name.
The project record is the one group creation writes, plus `location`, a strong
reference `{ uri, cid }` to that record. It has no `visibility` field, which readers
take as public.

The client chooses both record keys, so a retry finds what an earlier attempt wrote.
The server reads both keys first. A project already there with the same content,
apart from `createdAt`, and pinning the stored location's CID is returned without a
write. Different content at either key answers 409 `project_conflict` before any
write. Otherwise the server creates the location, reads it back for its CID, creates
the project and reads it back through the same reader as `getProject`. That read
must show the same title, description and place, public visibility and the person's
own repository. A lost response or a partial write finishes on a retry with the same
body. `requestId` is checked but not stored.

A missing grant answers 403 `project_consent_required` before anything is read, and
so does a write the PDS refuses. A bad body answers 400 `invalid_project_command`.
Any upstream failure, a group repository or an unapproved PDS answers 503
`project_workspace_unavailable`. No provider text is returned and nothing is logged.

`project-commands.test.ts` and `certified-project-auth.test.ts` prove this against a
synthetic PDS and OAuth fixture, including that `link` and `support_review` accept
the new project. Hosted proof is still needed: Certified must accept the
`org.hypercerts.collection` and `app.certified.location` create scopes for this
client, and a hosted write and independent read-back of both records are unproven.
So is whether Certified's PDS validates location records against the lexicon.

### Production pilot preparation

On 12 November the user chose open project access rather than supplying two
tester DIDs. The `authenticated` access mode implements that choice without
weakening Certified session verification, current group membership, explicit
workspace grants or editor/admin rules. Signed-out, email-only and unauthorized
workspace requests remain rejected. Hybrid retrieval, optional email hints and
group public support publishing remain off. This change is prepared for review;
it does not establish a production release or hosted acceptance. The earlier
two-account pilot procedure below is retained for restricted environments.

Platform records `20261110040828_weave_project_oauth` and
`20261110040924_weave_project_workspaces`. The website migration folder owns
copies with those versions. Read-only checks verified separate runtime roles
and denial of the workspace command to anonymous and authenticated clients.

Vercel built the gated backend as candidate `dpl_8DwTj9pMCEajRuUcW8v7QDRDErva`. The
stable Weave Preview alias continues to serve `dpl_ykn9ctFtKvsZbopsC4GgausFL511` while
the UI is in progress. The candidate has project actions disabled and
has no production alias. No live Certified action was used to verify it.

Keep project actions disabled while the UI is in progress. For the live
pilot, use the existing production Certified issuer, provision separate
runtime logins and project OAuth keys, confirm the group's backing PDS, and
set the two tester DIDs. The UI needs to complete project consent on return
and retry the intended command in the same Weave session. The pilot uses
fictional public project details and existing Certified test accounts.
