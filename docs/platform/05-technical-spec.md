# Technical specification: Regen Commons Weave (working name)

Status: draft for review · Date: 2026-10-31 · Audience: builders and technical reviewers
Companion documents: [PRD](04-prd.md) · [logical architecture](03-logical-architecture.md) · [research digest](06-research-digest.md) (sources for every external fact below) · [saving and accounts](08-accounts-and-saving.md) · [agent scaffolding](07-agent-scaffolding.md) · [open decisions](open-decisions.md) · [design system](../../DESIGN.md)

Requirement identifiers (R1 to R47) refer to the PRD. The 6 November Certified-only revision and first-build contract in section 5 supersede earlier email-auth proposals. The broader schema below is a later target, not a replacement for the tested version-1 private saving contract.

Matching revision, 8 November 2026: section 7 owns the combined matching contract
for shared Weave entries and public projects with no stated needs or offers.
[Section 7.6](#76-build-plan-and-ui-handoff) is the next implementation sequence
and completion checklist. These are planned updates, not delivered matching services.

## 1. Design principles

1. Local first. Private draft analysis, transcription and extraction run in the browser. The server holds what people choose to save or share, the funder catalog, and a derived index of permitted public project evidence. Shared-entry matching uses the API to retrieve a shortlist; private draft matching uses bounded public downloads unless a separate server-query choice is introduced.
2. Reuse the shared Regen Commons Supabase project for Auth, `members`, `steward_roles` and the steward desk. Reuse the Resend sending domains, the brand, tokens and fonts, and the Funding Commons research pipeline and matching rubric.
3. Open by default: open schemas, open identifiers, export anytime, open source.
4. Small surface, explicit contracts. Every AI output is validated against a schema. Every write is idempotent and revisioned. Every cross-network share is consented and retractable.
5. Nothing blocks on a model. Every flow works with plain fields and keyword matching.

## 2. System context

```mermaid
flowchart LR
  subgraph Browser["Browser (PWA, mobile first)"]
    UI[Three-step intake, matches, places, recipes]
    LocalAI[Local AI runtime<br/>Transformers.js v4: embeddings, Whisper, small instruct model<br/>Chrome Prompt API when present]
    Parse[Document parsing<br/>pdf.js, mammoth, SheetJS, tesseract.js]
    Store[(IndexedDB drafts<br/>Cache API models)]
    UI --> LocalAI --> UI
    UI --> Parse --> LocalAI
    UI <--> Store
  end
  subgraph Vercel["Vercel project: weave.regencommons.com"]
    Static[Static app shell]
    API["Node functions<br/>account and matching commands<br/>consented AI, later publication and introductions"]
    Bridge[Certified identity bridge<br/>auth.regencommons.com]
    Indexer[All-public project index refresh<br/>daily, started by Vercel Cron]
    Cron[Vercel Cron: project index refresh, later catalog import and pulse fallback]
  end
  subgraph Supabase["Shared Regen Commons Supabase project"]
    Auth[Supabase Auth: internal Weave session]
    PG[(Postgres + pgvector + PostGIS<br/>schema weave: initiatives, needs, offers, places, matches, recipes, consents, ai_runs, outbox)]
    Existing[(Existing: members, applications,<br/>private.steward_roles, notification_jobs)]
    Edge[Edge Functions: send-email hook, pulse composer]
    PgCron[pg_cron + pg_net]
  end
  Resend[Resend<br/>future consented notices: mail.regencommons.com]
  PublicProjects[Hypercerts public API<br/>Certified project records]
  Catalog[(Funder catalog<br/>funding-commons repo: research/, dist/data)]
  Murm[Murmurations index]
  KOI[KOI network nodes<br/>Gaia AI / Regen, Metagov]
  Cloud[Consented cloud AI<br/>Claude Haiku 5.5 via server proxy<br/>or Cloudflare Workers AI]
  Desk[Steward desk<br/>regencommons.com/admin]

  Browser <--> Static
  Browser <--> API
  Certified[Certified: person sign-in]
  Browser <--> Bridge
  Bridge <--> Auth
  Bridge <--> Certified
  Bridge --> PG
  PublicProjects --> Indexer --> PG
  API --> PG
  API --> Cloud
  API --> Murm
  API --> KOI
  Edge --> Resend
  Desk --> Auth
  Auth -. website auth mail only .-> Edge
  PgCron --> Edge
  Cron --> Indexer
  Cron --> API
  Catalog --> Cron
  Desk --> PG
  Desk --> Existing
  PG --- Existing
```

## 3. Repositories, stack and deployment

### 3.1 Decisions

| Decision | Choice | Why |
|---|---|---|
| Where the code lives | Evolve `regen-commons/funding-commons` into a Bun workspace, as in Green Goods: `packages/app` (new PWA), `packages/api` (Vercel function handlers), `packages/design-system`, and `supabase/` at the root (platform migrations, see 3.3). The live site (`dist/`), `research/`, `scripts/` and `tests/` stay at the root unchanged. See the [repository layout](09-repository-layout.md) | Keeps the catalog pipeline, tests and history in one place, and gives each runtime its own package, guide and checks; the directory UI is rebuilt inside the new app rather than kept as a second site |
| Frontend | TypeScript, Vite, React 19, no CSS framework; Workers for AI | The intake is stateful and worker-heavy; a component model pays for itself |
| Design system | Root `DESIGN.md` in the DesignMD format generates the tokens. The `packages/design-system` package (`@regen-commons/design-system`) holds layered CSS, fonts, brand and voice guides, and a pattern library. React components in `packages/app/src/ui` stay thin and render those classes | One source for the static library, the app and later the website. Website values are preserved and checked against a pinned copy. The website's component CSS is desktop-first, so it is not copied. See the [decision log](../../packages/design-system/decision-log.md) |
| Agent guidance | `AGENTS.md`, skills, rules, hooks and checks, built before UI code | Most code is written by agents. See the [scaffolding plan](07-agent-scaffolding.md) |
| Backend | Supabase (Postgres 17, pgvector, PostGIS, Auth, Storage, Edge Functions, pg_cron) plus Vercel Node functions for anything that needs server-held secrets or outbound calls | One trust boundary for data and auth; Vercel for the app shell and proxies |
| Auth | Certified only, through the email-free server bridge into Supabase Auth; see section 5 | One person sign-in; stable internal ownership without Weave credentials or email matching |
| Email | Future consented pulse, introductions and notices through the notification service | Certified owns Weave sign-in messages; website/steward auth mail remains separate |
| Hosting | New Vercel project in the existing Regen Commons team, on Hobby now and Pro once needed, with its root directory set to `packages/app`; `weave.regencommons.com` by CNAME; Node runtime (not Edge) for AI and share proxies. The existing project keeps the repository root and serves `funding-commons.vercel.app` from `dist/` until the redirect in section 15 | Same platform and team as the website, Funding Commons and the current agent. Hobby is for non-commercial use only, so the team moves to Pro (USD 20 per developer seat) once grant money pays a builder. Edge runtime is deprecated by Vercel and capped at 25 s to first byte |
| Licence | AGPL-3.0 for code (council to confirm); CC BY 4.0 for public data | AGPL keeps the option to import Coop modules; CLC software is also AGPL |

### 3.2 Runtime versions to pin

Transformers.js `@huggingface/transformers` 4.3.2 (upgrade from 4.2.0; 4.3 enables WebGPU on Safari 26 and exposes `getSupportedDevices`), `@huggingface/transformers-structured-output` 4.3.2, `onnxruntime-web` as resolved by Transformers.js, `@supabase/supabase-js` 2.118.0 (matching the website), `zod` 4.x, `pdfjs-dist` 6.4.x, `mammoth` 1.13.x, SheetJS CE 0.20.3 from the vendor tarball, `tesseract.js` 7.x, `jsonrepair` 3.15.x, React 19.3.x, Vite 8.x with `vite-plugin-pwa` 2.x, TypeScript 6.0 (not 7.0, whose package drops the compiler JavaScript API that `@vercel/node` uses to build functions), Node 24 locally, in CI and on Vercel, and Bun 1.4.2 for installs and scripts as today. The app shell pins React 19.3.1, Vite 8.3.5, `@vitejs/plugin-react` 6.1.2, `vite-plugin-pwa` 2.0.0 and TypeScript 6.0.3.

### 3.3 Supabase project and migration ownership

Weave uses the existing `Platform` Supabase project in the Regen Commons organization. It runs Postgres 17 in `us-east-1` and retains its project ref `ztygpuzldujfsqrubxic`. The shared project gives Weave one Auth user pool, direct foreign keys to `members` and access to the existing steward predicate `private.is_active_steward()`.

Two repositories cannot both push migrations to one project without desynchronising the CLI history. Decision: all platform tables live in a dedicated schema `weave`, and the platform's migrations are authored in this repository under `supabase/migrations/` but applied through a single owner. For Phase 0 the owner is the website repository's migration folder (platform migration files are copied there by pull request, numbered after the latest website migration). From Phase 1 the schema moves to a shared `regen-commons/supabase` repository that both apps consume, with generated TypeScript types published as a package. CI applies every migration from an empty Postgres 17 as the website CI already does.

Rules inherited from the website schema: enable RLS on every table and revoke defaults; write paths through `security definer` functions in `private` with `search_path = ''` and narrow `execute` grants; `security invoker` wrappers in `weave` for PostgREST; revision checks and `request_id` idempotency on every command; actor IDs use the authenticated UUID; display labels must tolerate absent email and never determine authority; no service-role key in any browser or Vercel function (Vercel functions use the user's JWT or a dedicated restricted role).

### 3.4 Environments

Local development uses `supabase start` with the combined migrations, `vite dev` and the website's fixture pattern with synthetic data and no provider keys. For the first hosted Certified test, a controlled Vercel deployment uses the shared Supabase project that Weave will launch with. Migrations go through the owner repository's reviewed release process. Production app releases run from `main` on Vercel.

## 4. Data model

All new objects in schema `weave`. Types are PostgreSQL. Only the essentials are shown; audit columns (`created_at`, `updated_at`, `created_by`, `revision`) exist on every mutable table.

### 4.1 Vocabularies (reference tables, seeded by migration)

```sql
create table weave.capital_forms (code text primary key, label text not null, definition text not null, sort int);
-- financial, material, living, social, intellectual, experiential, cultural, spiritual

create table weave.lenses (code text primary key, label text not null, sort int);
-- art_culture, research, technology, place_based, learning, funders

create table weave.stages (code text primary key, label text not null, sort int);
-- seed, sprout, flowering, tree   (Regen Commons stages of growth)

create table weave.exchange_terms (code text primary key, label text not null);
-- gift, exchange, paid, commitment, open   (Offers and Needs Market vocabulary plus commitment)
```

Themes reuse the funder catalog's theme vocabulary (the `sectors` and program `focus` strings), normalised into `weave.themes(code, label, aliases text[])` by the catalog importer so initiative tags and program tags share one space.

### 4.2 Accounts and membership

```sql
create table weave.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,                                    -- never asked for at sign-in; set later if the person wants one
  -- No required authentication email; future contact preferences are separate.
  member_id uuid references public.members(id),      -- link to a Regen Commons member profile when one exists
  membership_status text,                               -- mirror of members.membership_status, refreshed by trigger
  locale text not null default 'en',
  digest_frequency text not null default 'off' check (digest_frequency in ('weekly','fortnightly','off')),  -- opt-in only
  created_at timestamptz not null default now()
);
```

`weave.profiles` is created on first sign-in by a `security definer` function. `members` is never written by the platform; the membership path pre-fills the public `join` application and the steward desk links the profile when approved (existing `link-profile` command, extended to set `weave.profiles.member_id`).

### 4.3 Initiatives, needs, offers

```sql
create table weave.initiatives (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null check (length(name) between 1 and 200),
  description text not null check (length(description) <= 4000),
  summary text check (length(summary) <= 300),           -- one-liner derived, editable
  links jsonb not null default '[]',                     -- [{kind:'website'|'social'|'repo'|'deck', url}]
  stage text references weave.stages(code),
  lenses text[] not null default '{}',
  themes text[] not null default '{}',
  beneficiaries text[] not null default '{}',
  languages text[] not null default '{}',
  scale text,                                            -- local, regional, national, global, free text allowed
  eligibility jsonb not null default '{}',               -- optional: legalForm, registrationCountry, applicantType, fundingInstruments, orgSize
  visibility text not null default 'private' check (visibility in ('private','network','public')),  -- a draft never reaches this table
  status text not null default 'active' check (status in ('active','withdrawn')),
  steward_hidden boolean not null default false,         -- set by a steward with a reason; never applies to private rows
  share_scopes text[] not null default '{}',             -- 'murmurations','knowledge_commons','koi'; off by default
  confirmed_at timestamptz,                              -- last "still accurate" confirmation
  embedding vector(256),                                 -- mxbai-embed-xsmall-v1, computed in the browser
  rid text unique,                                       -- orn:regencommons.initiative:<uuid>
  content_sha256 text,
  owner_user_id uuid not null references auth.users(id),
  revision int not null default 1
);

create table weave.initiative_people (
  initiative_id uuid references weave.initiatives(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('owner','editor','contact')),
  primary key (initiative_id, user_id)
);

create table weave.needs (
  id uuid primary key default gen_random_uuid(),
  initiative_id uuid not null references weave.initiatives(id) on delete cascade,
  title text not null check (length(title) <= 140),
  description text check (length(description) <= 2000),
  capital_forms text[] not null check (cardinality(capital_forms) between 1 and 8),
  amount_min numeric, amount_max numeric, currency text,  -- financial only
  timeframe text, urgency text check (urgency in ('now','this_quarter','this_year','ongoing')),
  place_scope text not null default 'anywhere' check (place_scope in ('here','region','anywhere')),
  exchange_terms text[] not null default '{open}',
  purpose text check (length(purpose) <= 1000),           -- what you would do with it
  status text not null default 'open' check (status in ('open','met','withdrawn','expired')),
  expires_at timestamptz,
  embedding vector(256),
  rid text unique, content_sha256 text,
  revision int not null default 1
);

create table weave.offers (
  like weave.needs including all,                        -- same shape, plus:
  capacity text,                                          -- how much, how often
  audience text,                                          -- who it is for
  is_offering boolean not null default false,            -- carries commitment-pool voucher fields when true
  offering jsonb                                          -- {unit, capacity, place, timing, restrictions, terms, redemption, complaints}
);
```

Hybrid search: a generated `tsvector` column with a GIN index on `name || description || summary` for initiatives and on `title || description` for needs and offers; HNSW indexes with `vector_cosine_ops` on the embeddings (optional below a few thousand rows).

### 4.4 Places

```sql
create extension if not exists postgis with schema extensions;

create table weave.places (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('realm','subrealm','bioregion','ecoregion','basin','country','admin','custom')),
  code text not null,                                     -- dataset identifier, e.g. One Earth bioregion code, HydroBASINS HYBAS_ID, ISO 3166
  name text not null,
  parent_id uuid references weave.places(id),
  dataset text not null,                                  -- 'oneearth-2023','hydrobasins-v1c','resolve-2017','naturalearth','custom'
  level int,                                              -- Pfafstetter level for basins
  geom extensions.geography(multipolygon, 4326),
  centroid extensions.geography(point, 4326),
  unique (dataset, code)
);
create index places_geom_gix on weave.places using gist (geom);

create table weave.initiative_places (
  initiative_id uuid references weave.initiatives(id) on delete cascade,
  place_id uuid references weave.places(id),
  relation text not null check (relation in ('based_in','works_in')),
  source text not null check (source in ('pin','search','text','steward')),
  primary key (initiative_id, place_id, relation)
);
alter table weave.initiatives add column is_global boolean not null default false;
```

Assignment function `weave.places_for_point(lon, lat)` returns the containing bioregion, subrealm, realm, basin (one row per configured level) and country using `ST_Intersects`. Free-text locations resolve through a server-side geocoder (Nominatim with attribution, or Mapbox if a key exists) to a point, then through the same function; the derived places are shown so the user can correct them. Each place row stores attribution text for display.

### 4.5 Opportunities (funder catalog)

The catalog keeps its JSON contract (`dist/data/enrichment.schema.json`, `funders.json`, `program-conditions.json`, `eligibility-rules.json`, `fund-vectors`). The importer loads it into:

```sql
create table weave.funders (id text primary key, name text, display_name text, website text, record jsonb not null, imported_at timestamptz);
create table weave.programs (
  id text primary key,                                    -- documentId: <fundId>::<programId>
  funder_id text references weave.funders(id),
  name text, instrument text, route text,
  opens_on date, closes_on date, deadline_instant timestamptz,
  themes text[], regions text[], work_countries text[], applicant_countries text[],
  record jsonb not null,                                  -- the program object verbatim
  embedding vector(256),                                  -- from fund-vectors, same model contract
  rid text unique
);
create table weave.program_conditions (key text primary key, program_id text references weave.programs(id), record jsonb not null);
create table weave.eligibility_rules (id text primary key, program_id text references weave.programs(id), record jsonb not null);
```

Import runs on deploy and daily by Vercel Cron (once a day is the Hobby limit), verifying the release manifest hash and model contract before replacing rows in one transaction. The research workflow (Monday discovery, Thursday freshness, draft pull requests) is unchanged.

### 4.6 Matches, recipes, introductions

```sql
create table weave.matches (
  id uuid primary key default gen_random_uuid(),
  subject_initiative_id uuid not null references weave.initiatives(id) on delete cascade,
  kind text not null check (kind in ('partner','opportunity','opportunity_partnership')),
  object_id text not null,                                -- initiative uuid, program id, or program id + partner uuid
  partner_initiative_id uuid references weave.initiatives(id),
  score numeric not null, band text not null,
  breakdown jsonb not null, reasons text[] not null,
  state text not null default 'suggested' check (state in ('suggested','saved','dismissed','contacted','expired')),
  dismiss_reason text,
  engine_version text not null, computed_at timestamptz not null default now(),
  unique (subject_initiative_id, kind, object_id)
);

create table weave.recipes (
  id uuid primary key default gen_random_uuid(),
  base_kind text not null check (base_kind in ('program','problem')),
  program_id text references weave.programs(id),
  problem text,                                           -- when base_kind = 'problem'
  title text not null, idea text not null,               -- "the idea in a line"
  ingredients jsonb not null default '[]',               -- [{lens, capital_forms[], ask}]
  lead_initiative_id uuid not null references weave.initiatives(id),
  place_id uuid references weave.places(id),
  status text not null default 'forming' check (status in ('forming','drafting','submitted','funded','not_this_time','closed')),
  deadline date, working_doc_url text,
  visibility text not null default 'members' check (visibility in ('members','public')),
  revision int not null default 1
);
create table weave.recipe_members (recipe_id uuid references weave.recipes(id) on delete cascade, initiative_id uuid references weave.initiatives(id), brings text, joined_at timestamptz default now(), primary key (recipe_id, initiative_id));

create table weave.intros (
  id uuid primary key default gen_random_uuid(),
  from_initiative_id uuid references weave.initiatives(id), to_initiative_id uuid references weave.initiatives(id),
  match_id uuid references weave.matches(id),
  message text not null check (length(message) <= 1500),
  status text not null default 'sent' check (status in ('sent','accepted','declined','expired')),
  revealed_at timestamptz
);
```

Future introductions need separately consented, verified contact details; Certified sign-in supplies none. Addresses are revealed to both sides only when `status = 'accepted'` and disclosure is explicitly approved.

### 4.7 Consent, AI ledger, sharing, outbox

```sql
create table weave.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null check (scope in ('cloud_ai','cloud_transcription','share_murmurations','share_koi','share_knowledge_commons','intro_relay','pulse')),
  initiative_id uuid references weave.initiatives(id),
  policy_version text not null, granted_at timestamptz not null default now(), withdrawn_at timestamptz
);

create table weave.ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  tier text not null check (tier in ('t0_browser_model','t1_desktop_webgpu','t2_mobile_webgpu','t3_wasm','t4_cloud','heuristic')),
  provider text, model text, purpose text not null,       -- 'extract_initiative','extract_needs','extract_offers','transcribe','summarise_link'
  consent_id uuid references weave.consents(id),
  input_sha256 text, output_sha256 text, input_tokens int, output_tokens int, latency_ms int,
  created_at timestamptz not null default now()
);
-- Local runs are logged only in the browser by default; the user may opt in to sending local-run metadata (no text) for evaluation.

create table weave.shared_records (
  record_table text not null, record_id uuid not null, network text not null check (network in ('murmurations','koi','knowledge_commons')),
  rid text, remote_id text, content_sha256 text, last_event text check (last_event in ('new','update','forget')),
  last_sent_at timestamptz, primary key (record_table, record_id, network)
);

create table weave.outbox (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('pulse','intro','recipe','steward','system')),
  recipient_user_id uuid references auth.users(id), to_email text not null,
  template text not null, payload jsonb not null, idempotency_key text unique not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  attempts int not null default 0, last_attempt_at timestamptz, provider_message_id text, failure_code text
);
```

### 4.8 Row-level security (summary)

- `profiles`: owner read and update.
- `initiatives`, `needs`, `offers`: owner and `initiative_people` editors full access through commands; `anon` and `authenticated` may select rows with `visibility = 'public'`; `authenticated` with `profiles.membership_status = 'active'` or any signed-in account (configurable tier, R28) may select `visibility = 'network'`; stewards select `network` and `public` rows through the existing `private.is_active_steward()` predicate and never `private` rows. Aggregate counts come from views that expose no row data.
- `matches`: subject owner reads; written only by the matching job (restricted role).
- `recipes`, `recipe_members`, `intros`: members read per visibility; writes through commands.
- `consents`, `ai_runs`: owner read; insert through commands; never updated except `withdrawn_at`.
- `places`, vocabularies, `funders`, `programs`: public read.
- Policies use `(select auth.uid())`, one policy per command, membership checks in `private` functions, and an index on every column a policy compares.

## 5. Identity and access

Certified is the only Weave sign-in flow, per the [6 November decision](open-decisions.md#certified-only-sign-in-and-private-saving). Supabase supplies internal sessions and private data authorization. An internal account is created or retrieved automatically for the proven Certified identity, without separate credentials. There is no account-migration, manual identity-linking or alternate email-code path in the product or implementation scope.

- Use the tested server-side AT OAuth to OIDC bridge approach. Certified proves the person DID; the bridge validates the expected issuer and session DID and emits a stable subject without `email` or `email_verified`. Request only `atproto` identity scope. Configure the Supabase custom provider with `email_optional: true`, `openid`, PKCE and normal nonce checks. The flag permits absent email; omission of email claims is what removes this flow's email-matching input. [Supabase provider configuration](https://supabase.com/docs/guides/auth/custom-oauth-providers), [AT OAuth requirements](https://atproto.com/specs/oauth).
- Keep a fixed bridge issuer, provider identifier and subject mapping across deployments. The same verified identity must reach the same Supabase UUID. No name/email lookup, caller-selected account ID, manual linking or automatic ownership transfer. Unexpected conflicts fail without merging or moving data.
- The Weave callback establishes a host-only HttpOnly session cookie, Secure outside loopback, holding the Supabase access token for at most one hour, and a second host-only HttpOnly `SameSite=Strict` cookie holding Supabase's refresh token. Keep AT tokens and OAuth exchange state server-side. Neither token reaches JavaScript storage or a response body. `/api/account` renews the access token when under five minutes remain or it has lapsed, rotating both cookies and running the access predicate on the renewed session; the app checks back when the server says to. The matching, projects and project-consent endpoints renew the same way before their own authorization, so their 401 means the session ended. The renewal cookie lapses after 14 idle days, and no renewal succeeds 30 days or more after the original sign-in, read from the earliest `amr` timestamp in the token Supabase returns: Weave then revokes the session. Neither cookie is set to outlive the cap, so a browser stops at it; an access token copied out of a browser stays valid at Supabase until its own expiry, at most an hour later. A renewed token without `amr` timestamps is allowed and bounded only by the idle limit. A refused renewal (revoked, reused past Supabase's reuse window, expired or banned) ends the session and clears both cookies; an outage keeps a still-valid token and ends nothing. Sign-out renews a lapsed token if it must, then revokes the Supabase session with its refresh tokens. Use one-use, browser-bound state and PKCE on each leg, an allowlisted return task, and an explicit SameSite/CSRF design for callback correlation. Ordinary writes retain same-origin JSON checks.
- Weave's private access predicate requires an authoritative `auth.identities` record for the exact trusted provider and validated issuer/DID subject, plus an active session owned by that user, unexpired validity, non-anonymous status and no active ban. Confirmed email alone is insufficient. User-editable metadata never grants access. The database must enforce these rules for direct RPC/table access as well as the API.
- `AccountUser.email` is nullable. Do not invent an email, confirm an absent email or derive identity from a display label. Contact details belong to a separately consented future service. Shared website/steward Auth settings are outside this change; narrowing Weave authorization does not disable their sign-in.
- Sign-in restores the task but never saves, loads or merges a draft. A save to a group project's team draft uses a persisted request UUID and expected revision; an identical retry returns the same result. Opening a team draft, or a private save made before DL-155, on the device atomically backs up the complete device state before replacement. A team-draft save sends only checked fields, not source text, files or AI history; publishing sends only the reviewed public fields.
- Certified outage, denial or expiry preserves device work and offers retry through Certified. Sign-out revokes the Weave session and clears its cookie; test the disposition of associated bridge sessions separately. Never claim global Certified logout or deletion of local drafts. Recovery must restore the same Certified identity; replacement identities do not inherit saved work.
- Account, membership and authority to publish a project are distinct. Membership, team access and public publishing do not follow from sign-in.

### 5.1 First build: Certified sign-in and private saving

**Superseded in part on 26 November 2026 by DL-155:** Certified sign-in stays; personal private saving does not. Since step 4 of the [removal plan](08-accounts-and-saving.md#retiring-private-saves-and-weave-only-sharing) (27 November 2026), `/api/account` refuses a new save with 410 `private_saves_retired`. Saves made earlier stay readable, downloadable and deletable under D49 until step 7 removes them, no earlier than 26 January 2027. A need or offer now lives on the device, in a group project's shared team draft (D48) or in public listings. This section is the record of the first build and its proof; its Save outcome no longer describes the product.

**Outcome:** a person with a new or existing Certified identity signs in, explicitly
saves an ordinary initiative privately, signs out, returns through Certified and
loads the same saved document. No Ma Earth listing, public project, email access,
second credential prompt or account migration is involved.

**Baseline:** the proof reused the private-account API and app contract at
`495e95ae6ea27521f355bc7f10af1488a1e290d9`. The shared checkout inspected on 6 November
is `f158d8b`, with a health-only API and stub app routes. Begin implementation in an
isolated checkout of the current reviewed saving baseline, compare it with that
pinned commit, then apply this plan. Do not replace newer saving code with this
older shell or switch the shared checkout. The diagnostic implementation at
`/private/tmp/weave-certified-email-free-poc-20261106` is reference material, not a
repository package, production service or durable release artifact.

| Order | Owning paths and concrete work | Completion evidence |
|---|---|---|
| 1. Establish the deployable auth boundary | `packages/api/src/`: extract the proof's identity validation and callback contracts. Use maintained AT OAuth and OIDC libraries; record task-approved production pins in the workspace lockfile. Choose the stable issuer and prove routing in the Node deployment runtime, durable encrypted state, atomic one-use exchanges, expiry and signing-key rotation. Do not copy fixture login or linking routes. | Process restart and concurrent callbacks cannot lose or reuse authorization state. Wrong issuer/DID, nonce, redirect, browser binding and replay fail. No email claims, tokens or private drafts enter logs/URLs. |
| 2. Enforce Certified-only private access | `packages/api/src/account-contract.ts`, `account-provider.ts`, `account.ts`; website-owned database migration for `private.weave_actor()`. Keep nullable email parsing and require the trusted identity; remove the proof's confirmed-email alternative from Weave's predicate. Reuse existing private command ownership, revision, quota and idempotency behavior. | A Certified user with null email saves/loads; an email-only authenticated user, anonymous user, banned user, forged metadata, removed identity and revoked/expired session fail through API and direct database paths. No service-role bypass. |
| 3. Connect the app task | `packages/app/src/account/`, intake Finish, Settings and one-line `packages/app/api/` entries. Replace Weave's code-request/code-verification UI and API actions with the Certified start/callback flow. Keep explicit Save/Load, saved-card choice, atomic backups and sign-out. | New/returning Certified users finish the same task. No email entry or account linking appears in Weave. Drafts/files survive cancellation, failed local persistence, callback errors and tab conflicts. |
| 4. Prove the complete build | Isolated local Supabase first, then an authorized non-production hosted environment and preview. Keep the website/steward sign-in configuration unchanged. | Real Certified signup, sign-out/re-entry and second-browser Load preserve account UUID, initiative IDs, revision and full document content. Different Certified identities cannot read each other's data. A matching-email negative control detects accidental email-claim leakage. |

The auth surface needs a start operation, the two validated OAuth callbacks, OIDC
discovery/authorization/token/key routes, session status and sign-out. The bridge
uses a dedicated native Node service in the API package because the maintained
OIDC provider requires Node request/response objects. Its listener binds to
loopback behind trusted HTTPS ingress; it is not a Vercel Fetch handler. App-facing
start/callback and account handlers retain one-line app entries. The bridge has an
explicit protocol route allowlist and exposes no diagnostic, fixture, generic
proxy or linking endpoints. Callback success resolves only an allowlisted local
task. Account commands continue to use the authenticated user's Supabase token.

**Implementation evidence, 6 November:** the uncommitted bridge slice is in the
isolated checkout `.claude/worktrees/certified-auth-bridge`, branch
`codex/certified-auth-bridge`, based on the saving baseline above. It adds encrypted
Postgres state, atomic take/consume, grant-revocation tombstones, restricted runtime
access, explicit signing-key provisioning and rotation, and subject-only identity
claims. Five integration tests passed against disposable Postgres 17 and the real
OIDC provider, including process restarts during sign-in and before token exchange,
concurrent replay and invalid PKCE/redirect/client credentials. Certified responses
were synthetic. All 21 API tests, 78 app tests, both package typechecks/builds and
the catalog build/129 tests passed. The native entry also rejected privileged
database connections and missing HTTPS ingress headers while retaining its public
signing keys after restart.
This is fixture integration evidence, not hosted Supabase or live Certified proof.
**Next slice, 7 November:** the isolated build now connects `/api/sign-in` to
Supabase PKCE and stores encrypted, browser-bound callback state under a separate
restricted database role. The app exposes only Certified sign-in and preserves
device work before redirecting. Authentication performs no Save or Load. A candidate
SQL change requires the trusted Certified identity and current session for every
private command; email alone grants no access. Five real local Supabase tests passed
for identity rejection, revocation, private save/reload, revision/retry behavior,
owner isolation and durable single-use callback state. This is local evidence;
the candidate has not been applied to the hosted project. The app handlers also
passed Save/retry/Load against actual local Auth/REST with one synthetic email-free
session. Fixture browser checks passed at 360 px and 1280 px in light/dark themes
with keyboard access, reload, backups and cancellation. Real Certified browser
proof then passed on 7 November: in the ChatGPT in-app browser with local Supabase,
the user completed identity-only consent and returned signed in with the device
draft unchanged. Explicit Save, full-page reload and explicit Load succeeded
without another sign-in; Load created a device backup. A read-only database audit
confirmed one email-free Auth user, one trusted Certified identity, one session,
one privately owned initiative at revision 1 and one save command. The synthetic
device-only note was absent from the initiative and stored save response. The
temporary bridge and tunnel were closed after testing. This used an existing
Certified identity; it does not establish fresh signup or hosted readiness for
this build.
Stable hosting, secret ownership, operational alerts, key retirement, preview proof
and the independent auth review remain open.

**Operational slice, 7 November:** the isolated build adds `auth:check` and
structured bridge events without personal data. The host-local command checks the
restricted runtime role, encrypted state write/consume, stored signing material,
identity-only metadata and both public key sets advertised by the running worker.
It fails on denied state writes, corrupt keys or stale public keys after rotation.
Tests cover those failures, restart recovery, bounded HTTP probes, output privacy
and aborted connections. No public diagnostic route is added. The runbook specifies
health-runner and alert integration; the selected host still needs that wiring,
external HTTPS verification and full hosted callback proof before sign-in is enabled.

**First-build exclusions:** account migration/linking, alternate Weave sign-in,
contact-email collection, public project import/publication, document version 2,
partner discovery, sharing, teams and notifications. Keep the version-1 checked
saving contract. Later profile reuse can add provenance with a separate schema
change; authentication does not require it.

**Hosted test and launch:** reuse the shared project in section 3.3. Set up the
Certified provider, a stable bridge issuer and shared-project runtime credentials
once. Use the same issuer and signing-key set across test and release deployments,
with key rotation through the bridge runbook. Add the exact Weave return URL to
Supabase and keep the existing website Site URL and steward providers in place.
The shared project already had the private-saving schema from
`20261105082413_weave_private_accounts`. Migration
`20261108031732_weave_certified_private_access` installed the Certified-only
Weave access rule and durable bridge and callback state. The existing email-owned
initiative was confirmed to be test data. Its row was retained. Two separate
runtime logins passed verified TLS and privilege checks. The stable issuer is
`https://auth.regencommons.com`, hosted by the Vercel bridge. The test app uses
`https://weave-private-preview.vercel.app`. Namecheap publishes the CNAME for
the issuer and Vercel serves its HTTPS certificate. Discovery, the original
public signing key and the Certified callback metadata passed verification.
Platform has the email-optional `custom:certified` provider and allows the
Weave callback with its one-time `state` query. A hosted check followed the
redirects to Certified, and Platform retained the callback with its state
while rejecting a different path. On 8 November, a user signed in with Certified,
saved a private test initiative and loaded it after signing back in following
the bridge redeploy. Platform retained the same row at revision 1.

**Email entry in Weave.** The hosted test forwarded an encrypted email hint
through Platform to the bridge. The bridge then supplied the address in
Certified’s server-to-server pushed authorization request. Certified’s AT
Protocol provider accepts handles and DIDs in that request and rejects email
addresses. A real attempt failed at the bridge. Leaving the optional field
blank reached Certified’s normal sign-in screen in a browser control test.

For the hosted test only, the user approved the email in the redirect to
Certified. The bridge registers the pushed authorization request without the
address, then adds the email only to the HTTPS redirect to
`auth.certified.one/oauth/authorize`. Weave discloses that the URL can appear
in browser history and request logs. The app and bridge enable this path only
when provisioned with a shared hint key. The Certified identity and saved
initiative ownership still use the DID. Verify the direct code screen and
return to the saved initiative before extending this flow beyond the test.
[Certified email sign-in](https://docs.hypercerts.org/tutorials/epds)

**Isolated proof:** the [Weave Preview project](https://supabase.com/dashboard/project/jivfrekegfqgepvmmbdg)
and two preview-only Vercel deployments exercised the schema and hosting model.
The app Settings page rendered and the Node bridge retained its stable alias
across deployments. The isolated Supabase project held no user initiatives after
the test transaction rolled back.

**Preview schema:** migration `20261108001446_weave_preview_certified_private_saving`
installed the pinned website private-saving baseline and both Certified candidates
in one transaction. The hosted SQL check saved two initiatives for a synthetic
email-free account, revoked its session, and reloaded both under a new session.
A different account and an email-only account were denied. The fixtures rolled
back. RLS and grants passed on all ten tables. [Website migration source](https://github.com/regen-commons/regen-commons-site/blob/3a37d9230886a7c6b54711a7fb01afece7d884be/supabase/migrations/20261105082413_weave_private_accounts.sql)

For the hosted test, use dedicated shared-project runtime roles, `custom:certified`, `openid`, absent email
claims, `email_optional: true`, PKCE and nonce checks. Current hosted Supabase
documentation allows up to three custom providers on Free. The Vercel entry
requires the issuer host and forwarded HTTPS. Signing keys and interaction state
live in Postgres. Expired rows are pruned on traffic. Fresh signup, sign-out and
re-entry, second-browser Load,
cross-account denial and bridge redeployment must preserve account UUID, initiative
IDs, revision and content in the shared project. Use designated test initiatives
and verify that website and steward sign-in still work. [Supabase providers](https://supabase.com/docs/guides/auth/custom-oauth-providers),
[Vercel Node server support](https://vercel.com/changelog/deploy-node-servers-with-zero-configuration).

**Remaining implementation decisions** are tracked in the [central register](open-decisions.md#certified-first-build-implementation-decisions):
stable HTTPS issuer and host, Node runtime adaptation, durable state/key ownership
and rotation, and the non-production hosted environment. Resolve them in step 1
with evidence from the intended runtime. The local tunnel and process-memory stores are
not suitable release choices. The preview schema passed direct SQL tests. Hosted
sign-in and saving through the app still need a browser proof.

**Required checks:** focused API/auth tests, API and app package tests/typechecks,
SQL authorization and concurrency checks, rendered app proof at 360 px and 1280 px
in both themes with keyboard access, cancellation and expiry recovery, and the
repository CI suite on the implementation PR head. Add a second independent auth
review before merge. Label proofs local Supabase or preview and name the browser.
Hosted availability, refresh/expiry, revocation and cross-browser behavior remain
unverified until exercised in that environment.

The [email-free proof](research/certified-hypercerts-2026-11-06/email-free-saving-proof.md)
passed real Certified signup and private save/reload with 24 automated checks and
database denial evidence. Its confirmed-email eligibility branch and diagnostic
UI mean it is partial evidence for this stricter build, not release approval.

## 6. AI pipeline

### 6.1 Tiering and capability detection (R9)

| Tier | Detection | Engine and model | Footprint |
|---|---|---|---|
| T0 browser model | Feature-detected `LanguageModel.availability(...) === 'available'`, with supported text languages | Prompt API with `responseConstraint` = JSON Schema from Zod, after a tap | 0 MB app download; no browser model download initiated |
| T1 desktop WebGPU | `navigator.gpu` adapter with `maxBufferSize >= 2 GiB`, `deviceMemory` unknown or >= 8, storage quota headroom >= 3 GB, not touch-only | Transformers.js `device: 'webgpu'`, `dtype: 'q4f16'`, Qwen3-1.7B (1.43 GB) default; SmolLM3-3B optional | 1.4 to 2.1 GB cached once |
| T2 mobile WebGPU | WebGPU present but `maxBufferSize < 2 GiB` or iOS/iPadOS 26 or `deviceMemory <= 4` | Transformers.js Qwen3-0.6B q4f16 (570 MB), context capped at 2k tokens, total weights under 600 MB | 570 MB |
| T3 WASM | no WebGPU | Embeddings and reranking stay local (existing mxbai model, 24 MB); extraction uses heuristics or T4 with consent | 40 MB |
| T4 cloud (consented) | user opts in | Server proxy to Claude Haiku 5.5 (zero data retention organisation, EU inference where available) or Cloudflare Workers AI (Gemma 4 26B-A4B) | none |
| Heuristic | always | keyword banks per capital form and lens, sentence splitting, regex for amounts and dates | none |

Rules: show the exact download size from `ModelRegistry.get_file_metadata` before fetching; request `navigator.storage.persist()`; run app-managed downloaded inference in a Web Worker; browser-managed Prompt API sessions use the window API, which is not exposed in Workers; watch `device.lost`; warm the model in the background and answer with the heuristic draft immediately (the Coop cold-start policy); tear down idle models after 15 minutes; never auto-download more than 600 MB on a touch device; encourage home-screen install on iOS to escape the seven-day storage purge.

Step 3 connects keyword extraction and already available native capabilities only. `downloadable` and `downloading` do not enable the native option. The [D32 approvals and remaining gates](open-decisions.md#step-3-runtime-proposal-for-d32) permit Zod and the native Window exception; downloaded inference stays behind an unavailable adapter. No model weights, hosting or CSP change is included. Keyword extraction runs in a Worker where supported, with a text fallback; the four-field manual path requires no inference. Native sessions are created only for a requested build and destroyed on completion, failure or cancellation. A failed model leaves the keyword draft available for review.

### 6.2 Contracts (Zod, single source of truth)

The implemented initiative and device-draft schemas live in [contracts.ts](../../packages/app/src/describe/contracts.ts), using the approved Zod 4.6.7. They validate stored data and model replies; the outline below links to the implemented ask contracts. Device drafts retain raw unfinished answers, links, review edits and original file Blobs in IndexedDB. One writer per tab serializes saves. Failed reads preserve the stored record; failed writes keep recovery text and truthful memory-only status. Public fields remain editable; kept details survive a later fill.

Since 18 November 2026 ([DL-112](../../packages/design-system/decision-log.md#dl-112-several-initiatives-in-one-browser-and-the-latest-edit-wins)) a browser keeps several device drafts. They live in a database of their own, IndexedDB `weave-drafts` at version 1 ([DL-114](../../packages/design-system/decision-log.md#dl-114-several-drafts-live-in-a-new-database-and-an-older-tab-is-left-as-it-is)): the `drafts` store is keyed by draft ID, `backups` holds device backups, and `meta` holds `last`, the ID of the draft written most recently. A tab keeps the ID of its draft in `sessionStorage`, and a tab without one opens `last`.

The released build's database, `weave-device-drafts` at version 2 with one draft under `current`, is never upgraded. This build opens it only without a version number, which raises no version change, reads it and closes it, so a tab still running the released build keeps working and a rollback finds its database as that build last wrote it. When there is no such database the open is a create, and its upgrade is aborted so none is left behind. `bringAcross` copies the draft under its own ID and the backups under their keys in one transaction on `weave-drafts`, deleting nothing, and records in `meta` which version of the draft (`copied`) and which backup keys (`copiedBackups`) it has seen, so repeating it changes nothing and a backup deleted here is not copied back. A value that cannot be validated is left where it is.

The released build cannot tell this one that it wrote, so this build looks again at every start, when a tab becomes visible and when Your Initiatives opens. A draft that changed there replaces the copy here while this build has not edited it. When both changed, the later `updatedAt` wins (both builds stamp it from the device clock on every change) and the other version is kept as a device backup, unless the two hold the same content and differ only in bookkeeping (`version`, `revision`, `inputVersion`, `updatedAt`, `mark`, `proposalVersion`, `lastBuild`), compared with sorted keys, in which case this build's version stays and no backup is made. The card binding and `runs` count as content, and when the content is equal apart from them this build's version stays as the draft and the older tab's is the backup; equal or unreadable times leave this build's version as the draft. The loser's key is `between-builds:<draft ID>:`, which the cap of three on `replaced:` keys never touches. A read that is older than the version already seen, by revision and by time, is ignored, so a slow tab cannot write older words over newer ones. The first read waits at most three seconds for this copy, and every read or change of the released build's database is given at most eight (`EARLIER_WAIT`): a look that is not answered gives up and is tried again at the next look, and a deletion shares one eight-second bound across its look and its removal, with up to two more seconds for a second look, about ten in all; at the bound the removal's transaction is aborted through an `AbortSignal`, and the message says only what is certain. The copy never changes the released build's database. The one thing that does is a backup the person deletes for good: its copy there is deleted too, and so is the draft under `current` once this build may hold nothing more of that initiative (`removalReachesEarlierCopy` in `indexed-repository.ts`). The deletion runs `bringAcross` first, removes that draft only at the version recorded in `copied`, and brings across anything newer it finds instead of deleting it. A rollback shows the released build's draft as it last wrote it and hides, without deleting, everything written only to `weave-drafts`.

The service worker takes over at once (`skipWaiting`, `clientsClaim`) and reloads nothing. A tab keeps the build it loaded until the person reloads or reopens it, so two builds side by side is the expected state for a while after any release: a tab on the released build goes on storing to `weave-device-drafts`, and this build picks its words up at its next look. A reload of hidden tabs by the worker was built and dropped before release, because it could discard words the released build holds only on the page; DL-114 records why.

Two tabs on one draft follow latest edit wins. Each write is one transaction on the draft's ID that compares the stored version with the one the tab last read or wrote, by ID, revision, time and a random mark set on every revision (two tabs can produce the same revision in the same millisecond). When they differ, another tab wrote in between: the stored version is put in `backups` under a `replaced:<draft ID>:` key, at most three for one draft, and the tab's version is written. Nothing is refused and no state stops the tab. After a commit the tab posts `{ kind, id }` on the `weave-device-drafts` BroadcastChannel; the message carries no content. A tab showing that draft with no edit waiting reads it again from IndexedDB. A version this build cannot validate is never written over: the write fails and says so. Opening a loaded account card or a restored backup writes it under its own ID and backs up only what that ID held. The account's Save still uses the expected revision and a stable request ID, and is the only way an account card changes.

The describe step is one page ([DL-110](../../packages/design-system/decision-log.md#dl-110-describing-is-one-page-and-talking-fills-it-in-place)). The words said or typed are the draft's `composer`. `structureWords` in [structure.ts](../../packages/app/src/describe/structure.ts) runs the keyword rules in a Worker and then each engine in a list, today only the browser's built-in model when it is already on the device; consented cloud structuring (D35) would be one more engine in that list. `fillFields` in [fill.ts](../../packages/app/src/describe/fill.ts) puts the result into the four fields, records which fields it filled in `filled`, and never writes over a field the person typed or changed. Continue confirms the fields as they read with the details the person tapped. About it takes 400 characters and the form shows one link; the schemas keep 800 characters and six links so earlier cards still validate ([DL-111](../../packages/design-system/decision-log.md#dl-111-four-needs-and-four-offers-short-answers-one-link)).

The keyword rules are the fill wherever the browser has no built-in model. The name comes from `describe/names.ts` (`statedName`), which reads a labelled line, "called X", "we are X" and its Portuguese and Spanish forms, "at X, we", "X is a <kind of group>", "X, a <kind of group>", "X is based in", and a first line of up to seven words with no verb. The place comes from `describe/places.ts` (`statedWhere`): "based in" and its kin as before, and "in", "across", "from", "em", "no", "na", "en" and "desde" only when the sentence's subject is the initiative with a form of "be" or an apposition. `withoutLinkPointers` in `describe/fill.ts` drops from About it a sentence whose only content is a link the card holds. `test/keyword-fields.test.ts` holds twenty-one inputs and what each field gets. Both rules are bounded: a name is read from the first 4,000 characters and its first three sentences of at most 300 characters, a place from the first 20,000 characters with a window of 400 characters before each match and 200 after, and runs of spaces and line ends are normalised first, so no pattern backtracks over them. `test/keyword-speed.test.ts` holds each rule, and the whole fill, under 500 ms on 20,000 spaces, on line ends and on 2,000,000 characters.

```ts
export const CapitalForm = z.enum(['financial','material','living','social','intellectual','experiential','cultural','spiritual']);
export const Lens = z.enum(['art_culture','research','technology','place_based','learning','funders']);
export const Stage = z.enum(['seed','sprout','flowering','tree']);
export const ExchangeTerm = z.enum(['gift','exchange','paid','commitment','open']);

export const InitiativeDraft = z.object({
  name: z.string().min(1).max(200),
  locations: z.array(z.string().max(120)).max(8),
  isGlobal: z.boolean(),
  description: z.string().max(800),
  links: z.array(z.string().url()).max(6),
  stage: Stage.nullable(),
  lenses: z.array(Lens).max(5),
  themes: z.array(z.string().max(60)).max(10),   // post-validated against weave.themes with embedding nearest-neighbour snapping
  beneficiaries: z.array(z.string().max(80)).max(6),
  languages: z.array(z.string().length(2)).max(6),
  confidence: z.number().min(0).max(1),
});

// Need/offer draft schemas and per-step extraction now live in
// packages/app/src/intake/contracts.ts (Step 4).

```

Step 4's [ask contracts](../../packages/app/src/intake/contracts.ts) own the implemented need/offer shape and extraction response. At most four active cards per step can be added (five until DL-111; a step stored with five still validates, and the stored limit is five), and each may carry all eight forms of capital, with at least one required before sharing. Proposals may leave an unknown kind empty for correction. Both carry description, financial amount/range with explicit currency, place scope, exchange terms and status; needs add timeframe, urgency and purpose, and offers add capacity and audience. Open to anything is exclusive of the other exchange terms. These replace the earlier six-card extraction limit and four-kind cap.

The existing version 1 device draft gains defaulted `needs` and `offers` records, so old Describe drafts retain their identity, revision, words and files. Each step owns its composer, editable turns, file/link references, raw editor, source version and review version. Only the edited step's source version changes. Kept cards and removed source chunks survive re-extraction; pending input and stale builds block continuing, while empty steps can finish. Since DL-110 each list has one box for words said or typed: typing there changes no source version, Add To List commits the words as a turn and reads them into cards, and words whose reading fails go back into the box. Continue keeps the cards still in pencil. A need or offer's description takes 200 characters when written now; the schema keeps 600 for earlier cards.

Step 4 reuses the local speech and already available browser-model adapters. A keyword Worker returns up to four proposals and the total heard; overflow is explicit and the full source is retained. Model replies must refer to supplied source keys and pass the same schema. PDF text and unread-file reports use Step 3's approved parser. File/link data remains local, with no page fetch. The assistant record adds needs/offers metadata with zero cloud words. Downloaded inference and live cloud calls remain D32 and D35 gates.

`z.toJSONSchema()` produces the schema used by the Prompt API `responseConstraint`, by `@huggingface/transformers-structured-output`, and by the cloud proxy's structured output. Schema design for small models: flat objects, closed enums listed in the prompt, nullable fields instead of required free text, no `maxLength` constraints in the grammar (they distort output), greedy decoding.

### 6.3 Extraction pipeline

1. Gather: transcript text, typed text, parsed document text, fetched link summary (server-side fetch with a 1 MB cap and readability extraction; the summary is produced locally from the extracted text).
2. Chunk to about 1,500 tokens; extract per chunk; merge cards by embedding similarity (cosine >= 0.9 means the same card); final pass over the merged set.
3. Validate with Zod; on failure run `jsonrepair` and re-parse; then re-prompt once with the issue list; after two failures keep valid fields and mark the rest "needs your touch".
4. Snap themes to the catalog vocabulary by nearest neighbour on the shared embedding model; show unmatched themes as free tags.
5. Present cards; the user edits and confirms. Nothing is saved server-side until the person saves.
6. Log a local `ai_run` record in IndexedDB (tier, model, latency, schema pass, repair used). Users can opt in to send these metrics (no text) to improve tiering.

Evaluation: a fixtures folder with golden, noisy, low-signal and adversarial samples per step (the Coop method); CI measures schema pass rate, repair rate and median latency per tier on a reference machine; a release gate requires >= 95 percent schema pass on golden samples for the default model of each tier.

### 6.4 Transcription (R7)

Whisper through Transformers.js remains planned: `whisper-base` (about 77 MB int8, multilingual) on T2 and T3, `whisper-large-v3-turbo` q4f16 (about 0.56 GB) on T1. Capture with `AudioWorklet` at 16 kHz mono Float32; 30 s chunks with 5 s stride; language auto-detect; the transcript is shown and editable before extraction. Web Speech on the device comes first: Weave uses it when `processLocally` exists and `SpeechRecognition.available({ langs: [language], processLocally: true })` returns `available`, sets `processLocally = true` before starting, and may ask the browser to install its own speech pack from a tap ([Browser speech packs](open-decisions.md#browser-speech-packs-15-november-2026)). Where the browser has no speech on the device, Weave uses the browser's own recognizer only after the person agrees to a notice that it may send their voice to the browser's speech service; a device session never falls back to it ([Browser speech service](open-decisions.md#browser-speech-service-19-november-2026)). Cloud transcription remains a separate adapter under `cloud_transcription` consent.

### 6.5 Document and image input (R1, R8)

PDF text through pdf.js; when a page yields no text, render to canvas and OCR with tesseract.js (cap at 10 pages on mobile; offer cloud OCR under consent). DOCX through mammoth. XLSX and CSV through SheetJS. PPTX through OOXML unzip and `<a:t>` run extraction. Images: optional SmolVLM-256M (about 190 MB q4f16) caption on T1 and T2 to describe project photos; otherwise the image is kept as an attachment only. File size caps: 25 MB per file, processed entirely in the browser; files are uploaded to Supabase Storage only if the user attaches them to the published initiative.

Step 3 implements plain text, Markdown, CSV text and PDF text with approved `pdfjs-dist@6.5.438`. PDF parsing owns a same-origin module Worker, disables eval, WASM and font loading, and terminates with the build task. The worker is precached for offline use under the existing CSP. Original bytes remain in the device draft. Pages with no readable text and unsupported files are reported, not silently treated as read. Office parsing, OCR and image models above remain dependency gates; link fetching needs the server adapter. No file upload is connected.

### 6.6 Consented cloud fallback (R10)

- Server proxy `/api/ai` on the Vercel Node runtime (300 s maximum on Hobby); the browser never holds provider keys. Zero data retention requires server-side calls anyway (no CORS under ZDR).
- Default provider: Anthropic `claude-haiku-5-5` with structured outputs (`output_config.format`) and `inference_geo` set to the EU where supported; monthly per-user token budget; alternative provider Cloudflare Workers AI for cost or as a fallback. A self-hosted vLLM or Ollama endpoint on a community server (Hetzner GEX45 class) can be configured as a third provider in Phase 2.
- Consent dialog states provider, model, region, retention, what is sent (text only; audio and files never), and links to the ledger. Consent is per session or per field; withdrawal is one tap and is recorded. Cloud speech is the one exception to "audio never", with its own endpoint, notice and agreement: see [Cloud speech](open-decisions.md#cloud-speech-23-november-2026).
- The proxy stores only `input_sha256`, `output_sha256`, token counts and latency in `weave.ai_runs`, linked to the consent row; it strips email addresses and phone numbers before sending; the response is validated against the same Zod schema.
- A "Where did my data go?" panel lists each cloud call with the retention statement in force and offers CSV export.

## 7. Matching engine

### 7.1 Representations

- Reuse the existing embedding contract as the first candidate: `mixedbread-ai/mxbai-embed-xsmall-v1` (256 dimensions, q8). Pin model revision, tokenizer, pooling, normalization and text projection together. Compare its partner-retrieval quality with the lexical baseline before enabling it. Never compare vectors from different model contracts.
- Compute public project passage embeddings once in the indexing job, then only for changed content. Compute published listing embeddings from the exact public record in a restricted job; local vectors may accelerate a query but cannot determine authority or evidence class. Private query embeddings remain local. The public fund vectors continue to be generated at build time.
- Structured features: capital forms, lenses, themes (snapped), place set (basin, bioregion, subrealm, realm, country, global flag), stage, eligibility details, freshness (`confirmed_at`), status.

### 7.2 Cross-initiative matching (R12, R16)

**Revised 26 to 28 November 2026 by DL-155 and D48:** matching moved from entries
shared with signed-in Weave users to published listings, and a draft is compared
on the device. Steps 4 and 5 of the
[removal plan](08-accounts-and-saving.md#retiring-private-saves-and-weave-only-sharing)
are live. This section describes that build.

**Outcome.** A person describes an initiative and its needs and offers on the
device. Partners For You ranks the draft on the device against a bounded public
snapshot of public project evidence and other projects' published listings, and
nothing about the draft is sent. Once the project has published listings, the
server also matches those listings against other projects' published listings
and public project evidence, and Partners For You adds those results. The
counterpart does not have to use Weave or have stated a need or offer. Both
result types are part of this build, with different evidence labels and actions.
Partners For You on a draft needs the card linked to a project (the user, 27
November 2026). Certified proves the person's identity. Weave separately checks
who may act for a particular project.

#### Ownership and storage

- A personal project's needs and offers live in the device draft. Platform holds
  none of them; Make It Public sends only the reviewed public fields.
- A group project's shared team draft is one `weave.initiatives` row with
  `team_workspace_id` set, and its `weave.needs` and `weave.offers` child rows.
  Teammates with current group membership and a Weave grant read it; editors and
  admins save it with an expected revision and request ID (D48). It is private
  to the team, not end-to-end encrypted.
- Personal rows saved before DL-155 stay owner-only and read-only until step 7
  removes them (D49). Their `matching_*` columns no longer change: step 5
  withdrew every share and Platform refuses the share functions.
- Weave's working record of what it publishes, in `weave_workspace.support_listings`,
  is keyed by project link and entry. It holds the public record, its address,
  version and read-back state, and the request and state data needed to publish
  and withdraw safely. Matching and public pages read a listing as current only
  through one shared rule for a current, read-back listing (D47).
- Commands derive the actor from `private.weave_actor()` and check project
  authority, workspace grants and revisions inside the transaction. A
  client-supplied owner ID or the fact that the user is signed in cannot
  authorize a write.

#### Matching on published listings

- On the device: the draft is ranked against the public snapshot, which includes
  other projects' current listings, at most ten per project. Another project's
  published need or offer is a direct fit, labeled as that project's own ("The
  project published this offer"). Inferred capability and potential use stay
  possible fits.
- On the server: `listing_search` on `/api/matching` takes one of the project's
  own published listings as its query, for members of that project's workspace
  only (the user, 27 November 2026). It searches other projects' published
  listings, returned as direct fits under their own `listing:` address, and
  public project evidence. `listing_shortlist` in the workspace command offers
  the workspace's ten most recent listings, eight words each, to choose from.
- Rank pairs in both directions. Match A's needs to B's offers and A's offers
  to B's needs. Require evidence on at least one pair before place, theme or
  lens boosts apply. Reject conflicts in terms, place or timing where both
  sides are explicit. Keep missing details visible as unknowns. Return the
  counterpart and the exact entries that explain the result. Reward
  reciprocity when both directions are supported. A project that fits an entry
  twice is named once.
- Read and rank current listings on demand. A listing that is withdrawn,
  closed, expired or not yet read back leaves new results without waiting for a
  scheduled job. Authenticated results use private, non-cacheable responses.
- A partner is kept with the shortlist bookmark on the device (DL-153). The
  server keeps no saved or hidden partners: `/api/matching` refuses `preview`,
  `share`, `renew`, `withdraw`, `search`, `leads` and `set_lead` with 410
  `matching_shares_retired`.

#### Certified project integration target

This extends the current preview. The existing account, project, publishing and
matching APIs are the starting point. The verified link, workspace grants, team
drafts with unclassified entries and AT Protocol writes are implementation work.
The [decision register](open-decisions.md#project-integration-and-support-listing-validation)
tracks what still needs evidence or a decision.

The user [decided on 12 November](open-decisions.md#public-project-editors-decided-12-november-2026)
to use Ma Earth / Certified public project editors, then link the resulting
record in Weave. This supersedes inline project creation as the first-release
target. The app now preserves the device draft, stores a minimal account/draft-bound
return hint in session storage, and opens the chosen editor's public entry point.
Your initiative and Your Initiatives offer Find my project on return. Opening that
task refreshes authorized discovery; linking remains an explicit selection and
server-verified lookup. The hint contains no public profile, need, offer, file or
authority claim. Local fixtures stand in for external publication.

The live adapter applies the verified public fields and waits for durable device
storage before clearing the hint and publishing the selection to the interface.
This lets an initiative page remove its completed link task safely. Failed writes,
task cancellation and intervening edits retain the hint without publishing a new
selection; linking still uploads no private entries.

The app's legacy creator only resumes an existing frozen intent, and an unreadable
intent blocks a new external handoff. The server's create command is retained for
older clients; full retirement still needs review. Public support listings are
unchanged. No hosted configuration is changed by this
slice; real external publication and return remain release checks.

| Data or state | Authority and lifecycle | Module or API boundary |
|---|---|---|
| Person and session | Certified proves the person's DID. Platform issues the Weave session and retains the same internal account ID across sign-ins. | Keep the identity bridge, `/api/sign-in` and the existing account session flow. Project consent is scoped to the action that needs it and returns to the same Weave session. |
| Working draft and suggestions | The browser keeps source text, files, pending edits and local AI suggestions. Suggestions remain editable until a person publishes the entry. | Reuse `src/describe` for draft storage and `src/intake` for capital suggestions across extracted and typed entries. React holds the current editor and request state. |
| Group project's team draft | Platform holds a group project's shared team draft: the initiative UUID, stable need and offer IDs, revisions and workspace roles (D48). A team-draft entry may have zero to eight distinct forms. Personal saves made before DL-155 stay read-only until step 7 removes them (D49). | `team_load` and `team_save` on `/api/projects`, with an expected revision and request ID. `/api/account` lists, opens, downloads and deletes earlier personal saves and refuses new ones with 410 `private_saves_retired`. Keep authenticated records out of public caches. |
| Certified project and verified link | The upstream repository owns the public project profile, created through the chosen external editor. Platform associates its DID-based AT URI with one workspace and records the verification evidence, observed CID and link state. | The project API lists eligible projects and verifies/links explicit selections after return. Keep editor handoff and project commands outside the identity bridge. The browser sends the intended project reference, never the actor or their role. |
| Matching on published listings | Platform reads a listing as current only through one rule for a current, read-back listing. Sharing with signed-in Weave users ended in step 5, and Platform refuses its functions. Partners are kept on the device's shortlist. | `listing_search` on `/api/matching`, for members of the listing's project workspace. The share and lead commands return 410 `matching_shares_retired`. |
| Public support listing | The device draft, or a group project's team draft, holds the editable entry. The AT repository holds the public fields explicitly published under the [draft Lexicon](../../packages/api/lexicons/README.md), with their own AT URI and CID. Each listing needs one to eight kinds of support. | Make It Public reviews the entries from the draft; a group publishes from its team draft. Track the reviewed record and publication outcome on the server. |
| Public project evidence | The Platform index holds a rebuildable snapshot of permitted source passages, AT URI, CID and freshness. It never owns the project or confirms an inferred need or offer. | Keep ingestion and reindexing in bounded background jobs. Search a bounded API shortlist for network matching. The browser can refine it or use a bounded public snapshot for local previews. |

**Link and access.** Resolve the project to its canonical AT URI. The person's
DID identifies the actor, the project repository DID identifies the publisher,
and the workspace UUID identifies the Weave workspace. Verify authority for
personal and existing group projects. Keep existing personal project links
solo and preserve their canonical URI. Moving a project to a group
repository would change that URI and is outside the first release.
A database uniqueness constraint prevents simultaneous requests
from creating two workspaces for one project. If a workspace already exists,
check its grants and offer the access path without exposing private data.
A personal project links from the draft with `link` and no saved card (step 3
of the removal plan); a group project's workspace holds its team draft. No new
private save can become a workspace. Sign-in and a public AT URI confer no
workspace role.

**Existing group projects.** A verified group member can request workspace
setup for the project's canonical AT URI. Store the request separately from
the workspace. The requester can keep preparing the draft on the device. Pending
requests grant no access, reserve no project link, and expose none of the
draft. On approval, verify that the actor is a current Certified admin or
owner for the project's repository group. Establish the single linked
workspace and the approver's explicit Weave admin grant in one transaction.
The requester receives workspace access only through an explicit grant.
If another approved request already established the workspace, use its access
process. Use Certified's read-only membership result to verify group roles.
Its record-specific author check is internal to the write handler.

**New projects.** Follow the [external editor and return contract](08-accounts-and-saving.md#public-project-creation-and-return).
An aligned initiative that chooses Ma Earth creates its public organization and
project there using Certified. Other new initiatives use Certified's group/project
editor. Reuse an existing organization where possible; new team-ready projects
start under a shared group, which may have one owner. Preserve device work before
departure and resume authorized discovery on return. Private upstream drafts may
not yet be discoverable. Never automatically link by name or create a replacement
after a failed return. Keep person DID, organization/group DID, project AT URI and
Weave workspace UUID distinct. Link only after the same authority and workspace
grant checks used for existing projects. Ma Earth adoption of an already-existing
external project, membership synchronization, prefill and prompt-free handoff
remain unverified contracts. No token transfer or broader authentication scope
is authorized by editor navigation.

**Public profile changes.** After project creation or linking, teams edit
the public title and description in Ma Earth for a profile managed there, or in
Certified's project editor. Refresh Weave's view from the verified record at the
same AT URI.
Record the current CID and refresh time, and index changed public content
under its new version. Refreshing public fields leaves the private workspace
draft, entry revisions and published listings intact.

**Workspace access and visibility.** For a workspace linked to a Certified
group project, an admin can grant access only after Weave verifies the
recipient's current membership in that group. Enforce both membership and
an explicit Weave grant for team access. Teammates with read access can
see the team draft's needs and offers before they are published. A person's
device drafts stay outside this scope. Saving the team draft publishes nothing;
other initiatives see only what an editor publishes. On
confirmed removal from a Certified group, suspend the person's workspace
grants and reject their subsequent reads and commands. Keep their device
drafts and other workspace grants intact. Rejoining the group makes the person
eligible for admin review of their grant. A verification outage is distinct
from confirmed removal.

**Adding teammates.** Start in Weave. For a current Certified group member,
a workspace admin reviews the intended Certified identity and the Weave grant.
For someone outside the group, review the separate Certified membership
change and its group-wide permissions. Require current Certified authority
to add the member. Confirm membership before applying the workspace grant.
If the group addition succeeds and the Weave grant fails, show both outcomes
and retry the grant without adding the person again.

A pending invite can be shared before a teammate has a Certified account.
It carries no team access. On return from Certified sign-in, bind the pending
claim to the authenticated DID. An admin explicitly confirms that identity
before any group change or workspace grant. Expire pending invites, support
revocation and reject replay or claims by a second account. Check the current
workspace grant and Certified authority again when applying the change.

**Workspace recovery.** When a group workspace has no active Weave admin,
verify the requesting person's current owner role for the linked Certified
group. Require an explicit recovery action. Check that the workspace still
has no active admin in the transaction that grants access and records the
actor, verified group and time. Concurrent recoveries must not create
duplicate grants. Keep the workspace ID, entries and team work intact.
Leave the workspace unchanged if owner verification is unavailable or an
active admin is already present.

**Workspace publishing.** A current group member with a Weave editor or admin
grant can review and publish selected needs and offers from the team draft,
including entries another teammate drafted (the user, 28 November 2026). Enforce
that grant, current group membership and project and entry eligibility on the
server when confirming the reviewed record; Certified also enforces the record's
author permissions on each write. Group publishing stays off in production until
`WEAVE_SUPPORT_GROUP_LIFECYCLE_VERIFIED` is set.

**Listing lifetime.** A listing can carry an optional end date (`expiresAt`).
Without one it stays current while it is open, read back and its project is
eligible. Closing or withdrawing it removes it from subsequent results. Show
any end date in review and enforce it on reads. Keep the listing lifetime
separate from the ten-minute review used to confirm the exact record. Sharing
for matching, with its 90-day cap, ended in step 5 of the removal plan.

**Command contract.** Project discovery returns authorized project references
and the link state for the active initiative. Setup requests accept the
project URI and return a pending status. Approval accepts the request ID,
rechecks group authority and returns the linked workspace or an existing
workspace access result. Link accepts the chosen project URI and expected
initiative revision; a personal link from the draft sends no saved card. Link
returns the existing or newly linked workspace
and confirmed project reference, or a recoverable result such as access
required or project verification unavailable. Recheck the
actor, grants and revision on the server before committing. Keep team-draft
saves and the public index independent of these operations.

The existing inline Create implementation accepts reviewed public fields, group
handle, expected initiative revision and a request ID. Retain its frozen intent,
separate group/project receipts and read-back recovery until a reviewed retirement
handles every pending operation. An interrupted legacy creation is not a reason
to create another group in an external editor. A handle match cannot establish
ownership. Preserve the intended AT URI and private work while reconciling it.

**State changes.** Treat the project link and public publication as separate
states. A workspace can be unlinked, linked or paused pending verification. A
listing can be pending, public and current, or ineligible through closure,
withdrawal or expiry. A stale or revoked project verification pauses matching
eligibility and new publication until verified again. Keep the team draft
available under its Weave grants. A teammate's departure alone leaves existing
team listings active when other authorized teammates still represent the project.
They can update or withdraw the team's entries under the relevant permissions.
If the project link itself is paused for loss of authority, require fresh
verification before its listings take part in matching again. Confirmed deletion or
unlisting pauses matching for the linked project and removes its public
evidence from new results. Queue withdrawal for the project's Weave-published
listings, and suppress those listings in Weave while withdrawal is pending.
A temporary source outage does not trigger withdrawal. Keep team work
accessible to authorized teammates.
Only restoration and verification of the same project AT URI can recover the
link in the first release. A replacement project has a different workspace.
On initiative switch or sign-out, clear workspace state and ignore
responses from the previous workspace or session.

**Public support publishing.** Public project creation belongs to the selected
external editor; it is separate from this Weave-owned listing command. Preview
the exact public support fields and destination before a write. A personal
project publishes from the device draft, confirmed by the person whose verified
Certified DID owns the repository. A group project publishes from its team draft,
confirmed by a current group member with a Weave editor or admin grant and a
verified right to make that write in the Certified repository. Check the scoped
AT Protocol grant and the reviewed record before sending. Certified can distinguish creating a listing from updating one
authored by another teammate. Use a durable operation record with the intended
repository, record key and expected revision. On retry after an uncertain response, read back the same AT
URI and check the result before attempting another write. Store the confirmed
CID and surface a pending or failed outcome without losing the draft. Keep a
stable record key across republishing. A listing published from the device
draft does not follow later edits: it stays as published until the person
publishes again at the same key or withdraws it, from any device signed in with
authority for the project. A listing published from a group's team draft
follows it: editing published fields, or closing or deleting the entry, queues
withdrawal with the team-draft change, and closing ends matching in the same
operation. Suppress withdrawn revisions in Weave
and show withdrawal as pending until upstream read-back confirms it. Allow
withdrawal even when the project link is paused, provided the actor has the
required upstream authority. If authority is unavailable, keep the request
visible for an authorized editor to resolve. Replacement details stay in the
draft until explicitly republished. Use the expected public CID and operation
ordering so a delayed withdrawal cannot remove a replacement.

When another AT Protocol app withdraws a listing, verified read-back changes
only the public listing state. Keep the draft entry. Independent readers can retain previously public records.

**Build order.** Prove personal and group authority, scoped consent and read-back
in test projects first. Then implement links and workspace grants without
replacing earlier saves. Extend private entry validation and editable capital
suggestions, then enforce project and entry eligibility in network matching.
Test creation in each external editor and return to verified discovery, a
second project under one organization, private upstream drafts, canceled handoff
and repeated returns without duplicate links. Test adding an existing group member, a
new signup through a pending invite, and a group addition followed by a
failed Weave grant. Prove a member can request setup but only a current
Certified admin or owner can approve. Test competing approvals, authority
lost before approval and an existing workspace that accepts only access
requests. Test duplicate links, revocation, unclassified save and reload. Verify an external public profile update refreshes the displayed
project and its index without changing the team draft or published listings. Preserve
legacy create recovery for lost group/project responses, occupied handles and
confirmed groups with a pending project. Validate the
independent support listing in a disposable repository. The first-release
publish action requires a successful independent read of both listing kinds,
authorized personal and group writes, denial without consent or authority, and
confirmed update and withdrawal. Test closure, confirmed project deletion
or unlisting, and withdrawal in another AT Protocol app. Prove that a
provider outage does not trigger withdrawal and that a retry cannot create
a duplicate record or remove a newer publication. Certified display and partner ingestion are separate
integration work. Corpus and ranking checks remain in the
[matching build plan](#76-build-plan-and-ui-handoff).

**First backend slice.** `POST /api/projects` accepts a canonical project AT
URI for lookup, solo link, setup request, approval, activation and group grant
commands. Creation uses a saved initiative revision, a reviewed public
profile and a stable request ID. A normal link or grant verifies current
Certified membership on the server. Adding a current Weave user to the
Certified group also requires approval of the wider group permissions.
**Team drafts and matching.** In the local backend, a group workspace can
save one initiative document under its workspace ID: the group project's
shared team draft (D48). It starts empty and keeps personal drafts separate. Teammates with a current Certified membership
and an active Weave grant can load it. Editors and admins can save using a
request ID and expected revision. A team-draft need or offer can be saved
before its kinds of support are chosen.

Matching checks the same workspace access and verifies the linked Certified
project. `listing_search` uses read access, for members of the project's
workspace. Unclassified entries cannot be published. The network matcher reads
only current, read-back listings from linked projects; reviewing shares and
saving leads ended in step 5 of the removal plan. If the server confirms that a project disappeared or
became unlisted, it pauses matching and keeps team work accessible to
authorized teammates. A restored link needs fresh verification before its
listings can reappear in matches. The database cutover removes direct matching RPC
access for browser sessions.

Pending invites for people without a Weave account and public listing
publication follow in later slices.

Project actions use a separate Certified OAuth client. Start through
`POST /api/certified-project-consent` with the needed action
(`membership`, `workspace-members`, `create-project` or `add-member`).
After the Certified callback, POST `{ "action": "finish" }` to the same
consent endpoint from the original Weave session. The grant is bound to that
session and DID. Only then call the project command. The first sign-in
continues to request identity only. The [staging setup](../../packages/api/CERTIFIED.md#certified-project-backend-preview)
lists the isolated configuration and verification cases.

#### Public project evidence in the same experience

| Query and evidence | Allowed result | Required limit |
|---|---|---|
| Owned need and another project's current published offer | A direct need-to-offer match | Enforce read-back, open status, terms, capacity, place, timing and expiry. Confirmation is a representative's statement, not a guarantee of delivery. |
| Owned need and a publicly stated offer or resource | A published offer to check | Preserve the source's words and unknown availability or terms; fetching a page does not confirm capacity. |
| Owned need and a passage describing relevant work | An inferred capability | Relevant experience only; no claim that help is available. |
| Owned offer and another project's current published need, or a public request | A direct match to a published need, or a published request to check | Distinguish a published listing from a statement found in a source. |
| Owned offer and project activities that could use it | A potential use of the offer | Explain the supported activity and label the benefit as inferred. Do not create a need on behalf of that project. |

Evidence belongs to a particular assertion, not a whole project's badge. Store
the project reference, source URI and CID/content hash, supporting passage and
field path, source/fetch dates, extraction version and evidence kind. Missing
information stays unknown. Keep these observations outside `weave.needs` and
`weave.offers`; indexing a project creates no owner, account or confirmation.
The [external research](research/certified-hypercerts-2026-11-06/technical-spec.md#evidence-and-confirmation-contract)
adds upstream provenance and authority constraints; this section owns the build.

Show both sources within Partners, grouped by the owner's need or offer and
clearly labeled by evidence. A published request is not a capability, historical
work is not current capacity, and the same theme alone is not a useful match.
One-way fit is sufficient. Do not fill absent reciprocal asks with invented or
zero-valued answers. A linked workspace can see public-source suggestions
for draft entries under the separate privacy path in section 7.5.

Someone can keep a match with the shortlist bookmark on the device (DL-153) and
open its supporting source. For a published listing, show the public record and
the linked project's public profile. For an external suggestion, link to the
public evidence. On reopen, recheck availability before displaying the
supporting details. Existing public contact routes are available through the
source. A bookmark sends no invitation.

The [acceptance checklist](#release-acceptance-to-revisit) requires both a
two-account match between published listings and external evidence in both
directions.
The starter public-source catalog is a small lexical prototype, not a Certified
project index. Its experience and published statements must never become
confirmed needs or offers. The existing funding engine remains a separate path.

#### Retrieval and ranking contract

1. Query each open published listing, or each open entry of the draft on the
   device, separately. A need retrieves offers and capability
   evidence; an offer retrieves needs, public requests and evidenced potential uses.
   Retrieve with full-text search and embeddings, fuse ranked lists rather than
   adding incomparable raw scores, and keep a lexical-only fallback. Start the
   experiment with 50 to 100 passages per entry; tune the cap using recall and cost.
2. Apply access, read-back, open status and expiry checks in the database
   before returning any data. Apply explicit terms, place, timing and audience
   conflicts to each pair. Unknown geography is not proof of local availability;
   a global or remote offer does not need an arbitrary shared-watershed boost.
3. Rank direct matches and possible fits separately. Show both when they
   qualify, and distinguish public statements from confirmed entries and
   inferences. Rank within each kind by relevance to the particular entry and
   compatible scope. A well-evidenced possible fit can appear when timing,
   availability or another important detail is unknown. State what to verify.
   Shared themes alone provide insufficient evidence. Use source freshness
   and genuine reciprocity as explained refinements. Deduplicate by stable
   project and entry identity so extra documents cannot buy extra rank.
4. Return reasons tied to exact passages or entry IDs and revisions, plus unknowns,
   evidence kind, permitted actions, source dates, corpus/model/engine versions and
   coverage status. Local refinement cannot upgrade evidence or access rights.
   Show no numeric fit bands until evaluation gives them a defensible meaning.

This replaces the earlier uncalibrated weighted formula and its fixed bands.
That formula assumed both sides had stated asks; it is not a release gate or a
fallback for missing evidence. The partnership-scoring sketch in section 7.4 is
later work and cannot use inferred experience to lift a funding eligibility cap.

#### Public-source discovery prototype

The workspace prototype uses a small static catalog of attributed public facts. A
browser-local lexical pass compares each kept, open need with candidate evidence
and each kept, open offer with publicly stated requests for contributions.
Matching requires a shared topic. Capital overlap breaks otherwise equal topic
counts, and known place or exchange-term conflicts exclude a result. Partners for you
also reads each entry with its initiative and each project as a whole, and ranks on
complementarity: the role the entry asks for, fields and place in common, and money
only from projects that fund others. A project can then appear without repeating the
entry's words, always as inferred evidence
([DL-144](../../packages/design-system/decision-log.md#dl-144-partners-for-you-matches-on-complementarity)). Keep one
candidate per ask, using the strongest applicable evidence, and group the results
by evidence type. Show the shared terms and source. A local requirement with
unknown public scope is marked for checking, and an unverified scope cannot
qualify as a direct confirmed offer.

The starter catalog covers Coop, OpenStreetMap, Public Lab and Art+Feminism.
Its entries are evidence of work, published resources or public calls for
contributions. Current offers would require an authorized, dated confirmation.
No partner count, score or funding eligibility is inferred from a Certified
identity or project listing. Saved leads are local draft data. Finish and Partners
use the same result path, while Initiatives shows the public evidence for browsing.
This prototype leaves the existing funding ranking independent. The broader
corpus and owner-confirmed sharing are part of section 7.6; partnership eligibility
evaluation remains later work.

### 7.3 Opportunity solo score (R13)

Reuse the existing Funding Commons rubric unchanged: thematic fit (0 to 100 from shared specific terms and semantic similarity with the published anchors), readiness (next practical check) and research priority (purpose, geography, access, award points with the documented caps). Weave's Funding and its MCP tool keep the rubric's readiness and research priority, and grade fit from the themes and places the initiative and each program name, over the rubric's results: the field of work first, then the people served, then the tools used, with the program's own country or region raising it ([DL-143](../../packages/design-system/decision-log.md#dl-143-fundings-fit-reads-what-an-initiative-does-and-where-it-works)). Funding and the MCP tool list the strongest level of fit first and, within a level, closed calls after the others ([DL-163](../../packages/design-system/decision-log.md#dl-163-closed-calls-come-after-the-others-at-their-level-of-fit)). The live site keeps the rubric's own fit and order. The initiative's eligibility details map onto the existing project fields (work countries, benefit countries, applicant base, registration, applicant type, funding instruments, goal range). Program condition answers remain per initiative and per source date.

Step 5's [catalog adapter](../../packages/app/src/funding/catalog.ts) validates the committed release and retains all 699 funders, 727 researched programs and 41 overview records: 768 browseable entries. The app imports the root matching modules without moving or copying them, preserving the live site. [Local evaluation](../../packages/app/src/funding/engine.ts) uses the full corpus index and the unchanged rubric for each program; parity tests compare the live engine's best results. The current adapter supplies keyword evidence only. Semantic downloads remain behind the existing runtime, hosting and CSP gates; no score is invented for visitors.

Optional funding details and raw unfinished edits live in the device draft, separate from intake source revisions. Blank country, applicant, instrument and budget facts remain unknown; typed locations are not mapped into eligibility facts. Program answers keep their exact condition key and source date. Missing screening data invokes the rubric's provisional limits. Public JSON assets are precached with the app, including the 3.6 MB catalog; the per-file cache ceiling is 4 MiB. Private drafts never enter that asset cache. Stale output is discarded when the initiative or kept funding details change.

The shared [validation runtime](../../packages/app/src/validation.ts) selects Zod's interpreter in both the page and Workers. Its optional JIT probe triggers an `eval` CSP violation even when the library catches the error. The interpreter avoids that probe; a blocked-code-generation regression test and a startup CSP listener verify the unchanged policy.

### 7.4 Partnership score (R14)

This is a later, uncalibrated scoring sketch, outside the section 7.6 handoff.
It must be evaluated before use and cannot treat inferred capabilities or
potential uses as confirmed availability or satisfaction of program requirements.

For an opportunity O and subject A with a solo score capped by at least one gap:

1. Enumerate gaps from the existing eligibility and readiness output: a prerequisite category (applicant model, beneficiary, leadership, history, partner), a geographic condition (work country, applicant base, registration, local component), an instrument mismatch, or a thematic coverage gap (program focus terms not covered by A's themes).
2. Candidate partners B have supported attributes that close at least one gap (registration country in the required set, lens required by the program such as research or place-based, themes covering the missing focus terms) and a separately validated collaboration fit with A. Do not reuse the removed "partial" score band or infer commitment from topical similarity.
3. Combined profile: union of themes, places, lenses; eligibility details from whichever partner satisfies each check. Re-run the solo rubric on the combined profile to get fit and priority; the cap that B lifts is lifted only if B's attribute satisfies that specific rule.
4. The earlier pairwise proposal was 0.6 × combined research priority (0 to 100, normalised) + 0.25 × partner score (A,B) + 0.15 × gap coverage ratio. It is not a live scoring contract for team slots. The prototype review supersedes its two-partner presentation limit: requirements can have several selected initiatives. D29 must settle sourced requirements and explained multi-partner scoring before that integration.

Step 5 implements [Team slots](../../packages/app/src/ui/TeamSlots.tsx) as development-only fixtures, separated from real catalog terms. Coverage counts each requirement once, even if several picks meet it, and de-duplicates selected initiatives across requirements. A single initiative may cover several asks and receives one example request after review. This does not lift any eligibility cap or rerun the solo score. Private fixtures show counts, never names; production has unknown requirements/counts and no introduction control. Live requests and reminders need the Step 7 adapter.

### 7.5 Computation and fairness (R15, R16)

#### Shared index and local work

- Certified projects are the source of public project suggestions in the first
  release. Add other source adapters later. A resumable job reads every listed
  public project collection from the public Hypercerts API (user decision,
  15 November 2026; see [open decisions](open-decisions.md#all-listed-public-certified-projects-decided-15-november-2026)).
  Start validation on a
  sample across art, software, research and
  place-based work. At launch, target all eligible public projects that the index
  can enumerate and report measured coverage and lag. The browser continues to
  use a bounded public snapshot or API shortlist. Validate each record,
  deduplicate by DID-based AT URI, retain
  CID/version and source provenance, and index bounded passages. This is a
  rebuildable search projection in Platform, not a second project editing
  authority. No private Weave rows or account-to-project associations enter it.
- Keep a durable cursor/checkpoint, bounded batches, retry/backoff, per-record
  failures and content hashes. Recompute derived facts/vectors only for changed
  content or a changed extraction/model contract. Handle deletion and discovery
  restrictions; do not infer deletion from a failed page request. A complete
  traversal of the listing is the permission set; a failed or partial one changes
  nothing. Prove the upstream enumeration/change path before claiming full
  coverage. Hypercerts documents limited index coverage, not every project
  on every PDS. [API and indexer](https://docs.hypercerts.org/reference/services/hypercerts-api).
- The Weave API queries full-text and vector indexes in the existing Postgres
  database. Measure exact search first; introduce an HNSW index where measured
  volume warrants it. Check recall with restrictive filters, not only unfiltered
  latency. [Hybrid search](https://supabase.com/docs/guides/ai/hybrid-search),
  [pgvector filtering](https://github.com/pgvector/pgvector#filtering).
- A published listing is eligible once read-back confirms it. Lexical results
  work while embeddings are pending. A stale embedding or background job cannot
  revive a withdrawn, closed or expired listing: join it to the current eligible
  row before returning it. Return a bounded
  shortlist for optional local refinement; never download all authenticated
  entries to the browser or cache them as public PWA assets.
- Local workers can assist entry creation, embed a private query and refine a
  shortlist. Reuse pinned assets, cache models, cancel obsolete work on initiative
  or revision changes, and keep input responsive. A local generative model is
  optional, with a time budget; validated lexical/semantic results and grounded
  reasons remain usable if it fails. No per-match cloud LLM call is required.
  A server-side public-data embedding job and a third-party cloud AI request
  are different operations; neither authorizes sending private drafts to a model.

#### Privacy and freshness

- Listing searches use the caller's verified session and workspace membership,
  with one of the project's own published listings as the query. The server
  reads public records, not a draft. Draft query text is not sent to Certified or
  Hypercerts search as a side effect of this path.
- Under the [public-source decision](open-decisions.md#public-source-partner-suggestions-while-private),
  check the Certified session, workspace access and verified link before
  offering personalized suggestions. A linked initiative can see names and
  evidence without publishing. Match draft entries locally against bounded public
  snapshots and show their coverage. A later broader API search for private
  entries needs explicit disclosure of what query data would leave the device.
  Keep private queries on the device in the first release.
- The local implementation downloads public evidence using
  `POST /api/projects` with `{ "action": "public_evidence", "workspaceId": "…" }`.
  Solo links require ownership. Group links require current Certified
  membership and a Weave grant. The read works before any team document or
  shared entry exists. It returns up to 80 projects and two passages per
  project, excluding the linked project itself and records with expired
  permissions, unavailable sources or superseded CIDs. The browser holds the
  response in memory for up to five minutes and ranks kept entries in a
  worker. The request contains no entry text, IDs or embeddings. The UI
  shows source evidence, unknowns and the age and limits of the collection.
  The `/workspaces/<workspaceId>` view loads the group project's team draft,
  its needs and offers and the current access role. Editors and admins can add
  or change entries, save them to the team draft, then publish chosen entries.
  Viewers see the entries and publication state with read-only controls. The
  client keeps team documents in memory, apart from the personal device draft.
  Opening public suggestions requires no publishing. A save uses its expected
  revision and a stable request ID. Failed or conflicting saves keep the form
  available for recovery. A saved edit to a published entry queues withdrawal
  of the old listing before a new match can return it.
  Each match search checks eligibility again, so changes or withdrawals
  disappear when the other initiative refreshes results.
- Compute matches on demand. Recheck audience, revision, status and expiry at
  every authenticated read; return non-cacheable responses and clear transient
  network results on sign-out. Public evidence can use versioned caches. Source
  withdrawal takes effect when observed; report index freshness and uncertainty
  rather than promising immediate cross-network revocation. A shortlist
  bookmark keeps a reference, not a permanently valid offer assertion.
- The weekly pulse composes partners for a project's published listings when
  it runs (D50); no nightly job stores them first. Recheck underlying records
  again when a stored result is read or sent. Scheduled recommendation generation
  is not a prerequisite for the first working matcher.
- Exposure caps: in pulses, no initiative or funder appears to more than 10 percent of recipients in a week; ties are broken toward records with fewer prior impressions (an envy-reducing rotation, not a full stable matching).
- Feedback: `state` transitions on `matches` and introduction outcomes are the training signal; weights are tuned offline and shipped as a new `engine_version`. No online learning in the first year.

### 7.6 Build plan and UI handoff

**Historical since DL-155:** this plan and its evidence record the shared-entry
build of 8 to 11 November 2026. Its private Save/Load, sharing and saved-lead
work is retired by the
[removal plan](08-accounts-and-saving.md#retiring-private-saves-and-weave-only-sharing);
[section 7.2](#72-cross-initiative-matching-r12-r16) describes matching now. The
[release acceptance](#release-acceptance-to-revisit) list below is current.

This is the single execution plan for the next build, revised 11 November 2026.
The outcome is an authenticated owner adding, saving and sharing needs/offers,
receiving useful suggestions from both Weave entries and external project
evidence, and returning to the same work without another identity system.
Design work can start from the current preview and the [simplification handoff](handover/03-weave-preview-simplification.md).
The remaining acceptance checks below apply to release readiness.

#### Design and API integration, 11 November 2026

The implementation branch `codex/weave-social-live` starts from the design review
at `2cf6a7a`, including `develop` at `0520df8`. It connects the agreed social screens
to same-origin services through `LiveSocialProvider` and `createLiveSocialService`.
Team pages share the initiative card and status patterns; focused sharing and
publication dialogs retain server-reviewed commands. The old project-directory
layout is retired. Settings retains account and backup recovery.

Project selection is explicit and scoped to the signed-in identity and device
draft. Cached selection and acknowledged setup dates are display hints, never
access grants. Only the server's current workspace list and command authorization
permit team access. Home resumes only a currently granted workspace. A private
save missing from the first page is checked by exact ID; confirmed absence under
the same identity permits saving again without discarding device work.

Invitation links are the default. A workspace admin can alternatively submit a
Certified handle for server-side bidirectional identity resolution before a
separate grant. Optional group profile names and handles label project choices
without contributing authority. Project creation proposes an address and stores
one frozen request before the public write, retaining it across uncertain retries.

The `learning` lens is validated in matching summaries, the draft publication
Lexicon and candidate SQL. Public listings may include reviewed `lenses`; editing
that projection requests withdrawal before explicit republication. These SQL
changes remain candidates and have not been applied to Platform in this round.

The [journey coverage and local evidence](prototype/journey-coverage.md) records
each user flow, fixture proof at both viewport widths and themes, the public
search contract and the remaining hosted/database checks. Reminders, account
deletion and fund suggestions remain example-only. This implementation does not
enable the production pilot, deploy, or establish hosted end-to-end proof.

#### Earlier integration work, 10 November 2026

The next implementation combines the Certified project/workspace entry flow,
Claude's app snapshot, public index validation, invitations and public support
listings. The isolated implementation checkout is `codex/weave-support-lexicon`.
This status does not claim a merge, deployed migration or production pilot.

| Workstream | Implementation and local proof | Release gate |
|---|---|---|
| Project discovery and workspace selection | Paginated personal/group projects, verified memberships, accessible workspace links and admin setup requests. Listings use verified public metadata; private documents load only after an authorized Open. Personal projects retain their existing URI and solo workspace. New projects start in a group with one owner. | Final browser integration and two real Certified identities. Preserve initiative/entry IDs through return, switching and redeploy. |
| Design integration | Snapshot Claude's uncommitted app/design work into the implementation checkout, leaving its source untouched. Wire the revised initiative pages to real services and preserve development-only examples. | Required checks, independent review and rendered proof before consolidation into `develop`. No claim that the shared checkout or remote branch already contains it. |
| Public Certified evidence | Network cursor enumeration and aggregate audit are implemented. The terminal audit was blocked by the execution proxy. A later read-only Codex browser audit traversed 12 pages and observed 1,128 unique public projects, with no duplicate identities. This is the API's current view, not a consistent snapshot or proof of permitted ingestion. [Source report](../../packages/api/evidence/project-index-validation-2026-11-10.md) records this separately from an empty index. | A permitted real corpus, observed refresh/removal, domain coverage, relevance and host/device latency. Semantic retrieval remains disabled. |
| Launch behavior | Private saves may omit forms of capital; local keyword suggestions remain editable arrays. Sharing requires at least one reviewed form. An undated share stays active until closed or withdrawn. Pending invitations grant no access until the resulting DID is reviewed and current group membership plus an explicit workspace grant are verified. Public AT Protocol publication has separate reviewed fields, consent, durable requests, read-back and conditional withdrawal. | Group public publication remains disabled until the hosted group service proves safe conditional deletion. External edits produce a conflict rather than an unverified deletion claim. A public record may have no expiry; each review receipt still expires. |
| Readiness | The auth-check CLI no longer loads the OIDC server to validate configuration, retaining its original process deadline. New disposable PostgreSQL suites cover discovery, invitations and publication; the workspace suite includes open-ended sharing with vector retrieval disabled. | Docker socket access still prevents executing the new database suites here. Fixture success does not replace PostgreSQL, hosted Auth or the two-account production pilot. |

New SQL remains candidate SQL. Apply it only through the migration owner in
section 3.3, after the already deployed account/matching/index foundations.
The local dependency order is project OAuth, project workspaces, team content,
public evidence snapshot, project discovery, workspace invitations and support
publication. `weave-open-ended-sharing.sql` follows team content and the existing
matching-vector candidate. Do not reapply migrations already recorded in Platform.
Restricted runtime roles retain their separate credentials; these candidates do
not require a service-role browser key.

Local verification on 10 November passed `bun install --frozen-lockfile`,
`bun run typecheck` and `bun run ci`: 129 site/catalog tests, 150 API tests,
178 app tests, 20 design tests and 78 harness tests passed. The 37 opt-in
PostgreSQL/Auth/PostgREST tests skipped and remain unverified. The first CI attempt
could not download pinned model assets through the execution proxy. Reusing the
existing caches only after every SHA256 matched `research/model-assets.json`
allowed the complete normal CI command to pass. Tracked generated files and the
lockfile remained unchanged.

Rendered proof is **fixture, Codex in-app browser**. The integrated initiative
screen was inspected at 360 px and 1280 px in light and dark themes with no
horizontal overflow. Keyboard checks opened and dismissed the sharing review.
The actual team component showed private public-source suggestions to a viewer
without any mutation controls. A synthetic editor typed a need, received editable
forms of capital, changed the choices, saved privately and reloaded it. Sharing
only that need produced a direct fit while other entries stayed private; editing
removed the direct fit and withdrawal remained confirmed. An invitation entry also survived a single synthetic sign-in and displayed its
explicit access-request action without exposing team work. Public publication and
invitation state boundaries have fixture tests; their hosted browser flows and
real database guarantees were not proved by this rendering. The five-minute
review found the responsive structure and audience labels legible; final visual
polish and usability evaluation remain design work.

The verified integration base is `develop` at
`740a5d39c54cf02fc71c35d63abc5cbddd5c3335` in `regen-commons/weave`.
Git network transport was unavailable, so the connected GitHub API supplied the
commit metadata. Imported objects were accepted only when their exact Git hashes
matched the remote SHAs. The base tree matches the saved starting point; the
reviewed implementation was applied without changing the shared docs checkout.
The original unsigned local implementation commit is `7c6d876` on
`codex/weave-support-lexicon`. The separate integration worktree uses
`codex/weave-architecture-integration`, based on current `develop`.

On 10 November the user authorized the unsigned local commit and integration into
`develop`, while deferring live validation. Signing overrides apply only to the
authorized local commit commands; the configured signing policy stays unchanged.
The implementation checkout's `origin` is a local path to the earlier design
handoff checkout, not GitHub. Publication uses the verified `regen-commons/weave`
repository and its protected pull-request flow. No migration, environment setting
or manual deployment is part of this integration. The production pilot stays off.

The production pilot stays off during this integration. No current action adds
an account login method, automatically merges email identities, publishes private
entries or automatically turns a pending invite into access. Project creation and
linking are reviewed actions. Opening another initiative backs up the device draft;
copying a device card into a team is an explicit team save. A lost create response
keeps its frozen request for reconciliation instead of creating another group.

#### Starting point

| Surface | Recorded evidence | Remaining work |
|---|---|---|
| Certified-only sign-in and private Save/Load | Local tests and a limited hosted test passed; the user loaded their saved initiative after a bridge redeploy. Section 5.1 owns the evidence and limits. | Release hardening, fresh-user hosted acceptance for the final build, shared website/steward regression checks and independent auth review. Do not rebuild authentication or add migration. |
| Need/offer intake | The isolated implementation workspace has manual editing, kept entries, status and checked-document saving. | Durable per-entry sharing state, safe edits/reordering, expiry, confirmed audience and cross-account reads. |
| Public-source matching | A small static lexical catalog and local leads exist in the isolated workspace; Funding Commons supplies a pinned embedding pipeline. | Real Certified indexing, offer-to-potential-use matching, hybrid retrieval, durable lead handling and evaluation. This is not a deployed network matcher. |
| Full matching experience | Contract specified in sections 7.1 to 7.5. | No two-account-plus-external-corpus acceptance or latency benchmark has passed yet. |

Reconcile the existing `codex/certified-auth-bridge` implementation workspace with
these canonical docs before extending it; the docs checkout is not proof that
the implementation diff is merged. Preserve unrelated work and existing saved IDs.

#### Ordered work

Implementation started on 8 November in three coordinated sessions: owned-entry
storage and sharing APIs; external indexing and matching; and functional app
integration. The orchestrator owns contract alignment, integration, review and
final evidence. Local implementation and release acceptance are separate; the
evidence below does not mark hosted or corpus-quality gates complete. Named paths
below are ownership boundaries; a contract or module existing alone does not
establish a working service.

| Milestone | Updates and owning paths | Completion evidence |
|---|---|---|
| M1. Preserve owned entries | Extend `packages/api/src/account-contract.ts`, `account-provider.ts` and the existing Save transaction; update `packages/app/src/account/` and `intake/`. Reconcile need/offer child rows by stable ID instead of deleting them all. Keep the version-1 private document contract, revision/idempotency rules and existing five-per-kind limits. Candidate SQL follows section 3.3 through the website migration owner. | Existing initiatives reload unchanged with the same account, initiative and entry IDs. Add, edit, reorder, remove, close and reopen work without changing another entry. Stale saves, retry after a lost response, duplicate IDs and unauthorized writes are tested in local Supabase. |
| M2. Share and withdraw selected revisions | Add narrow preview/share/withdraw/renew commands in `packages/api/src/` with one-line app API entries; extend database authorization and the owner controls. Review the initiative summary plus exact entries, audience and expiry before sharing. Keep unselected entries private. | Two Certified-authorized accounts can read each other's shared projections, never each other's private documents. Save alone cannot publish. Changed shared content becomes ineligible until reviewed again; reorder/unrelated edits preserve sharing. Concurrent Save/Share, expiry, sign-out and direct Data API bypass attempts fail safely. |
| M3. Index external project evidence | Add a bounded adapter and resumable job under `packages/api/` plus website-owned schema changes for source/evidence projections, index versions and checkpoints. Reuse public API contracts and the pinned embedding contract. Validate corpus permission, coverage, stable IDs, updates, deletions and model/runtime costs. Keep the auth bridge separate. | A real permitted sample across art, software, research and place-based work can be indexed and queried without a user login to the source. Before launch, prove enumeration, refresh and matching quality at the agreed coverage target. Restart/resume produces no duplicate evidence; a source update invalidates the right version. Source outages produce partial/stale status, not fabricated records. No inferred need or offer is written into owner tables. |
| M4. Retrieve and explain both directions | Add the authenticated matcher in `packages/api/src/`, a browser-safe matching contract/rules module with no server imports, and update `packages/app/src/partners/`. Use one authoritative rule implementation for compatible server/local paths. Compare lexical and hybrid retrieval, apply eligibility rules, deduplicate, and return source-backed reasons and unknowns. | A shared need finds another owner's offer and a relevant external capability. A shared offer finds another owner's need and an external project's evidenced potential use. Missing reciprocal entries do not exclude a result. Explicit conflicts, negation, past work and identical unmet needs do not become direct matches. Withdrawal disappears on the next read. |
| M5. Connect the complete app flow | Wire active initiative selection, intake, Finish and Partners to the real commands. Add private save/dismiss handling for leads keyed by initiative, query entry and candidate; persist references/feedback separately from the version-1 checked document. Add local worker/cache integration with baseline results first. Keep funding behavior unchanged. The [project integration target](#certified-project-integration-target) adds the external editor handoff and verified linking to the four flows in the accounts guide. | Authorized users can edit entries. Switching cancels stale requests; saved leads survive return and show current evidence status. Empty, partial, stale, expired-session, offline and model-unavailable states are functional. External leads offer a source link. |
| M6. Prove quality, performance and release readiness | Add evaluation fixtures and a reproducible benchmark beside package tests; run the acceptance checklist below. Record migration/application versions, rollback and index-rebuild procedures, restricted job credentials and operational ownership. Update this status table with evidence, then prepare the UI handoff. | Local and authorized hosted proofs pass; a fresh Certified signup, Save/Load and sign-in after redeploy retain initiative/entry IDs and state. Shared website/steward access still works. Evaluation and latency reports name corpus, versions, device/browser and limitations. Required package, guidance and CI checks pass; critical auth/RLS work has a second review before merge. |

M2 depends on M1. M3's read-only source and corpus validation can begin while M1
and M2 are being completed. M4 combines M2 and M3; M5 connects the services; M6
proves the combined behavior. Do not defer the external-evidence path until after
the UI handoff. Dependency additions, hosted migrations and deployments follow
repository approval/release rules; this plan does not perform those actions.

#### Local implementation and evidence, 8 November

The implementation lives in the isolated `codex/certified-auth-bridge` checkout.
It is not merged. The matching slice is deployed to the Weave preview as recorded
below. The current contracts are
`packages/api/src/matching-contract.ts` and `partner-matcher.ts`; the functional
app uses them directly. No dependencies were added for this matching slice.

| Milestone | Implemented locally | Acceptance still open |
|---|---|---|
| M1 and M2 | Version-1 Save/Load compatibility, stable entry reconciliation, selected revision review/share/renew/withdraw, expiry and private leads. Real PostgreSQL tests cover two synthetic account identities, grants/RLS, stale retries, removal/re-add and a two-connection Save/Share race. | Full Supabase Auth/PostgREST and hosted Certified acceptance on the final migration. |
| M3 | Bounded public Hypercerts adapter, durable transactional checkpoints, restricted indexing role, source suppression and optional pinned passage embeddings. Since 15 November an all-public mode replaces the explicit manifest: a complete traversal of the listing is the permission set, refreshed daily by Vercel Cron, and `GET /api/public-projects` serves the shown cards. The [15 November evidence](../../packages/api/evidence/project-index-all-public-2026-11-15.md) covers a live traversal into local Supabase. | The first production refresh, hosted cron runs and measured freshness; relevance across all four domains. |
| M4 | Directional lexical matching, current shared projections, public evidence/provenance, unknowns, reciprocal fit, private leads and optional pgvector hybrid retrieval. A separate restricted worker embeds current shared query revisions. | Held-out relevance/recall and intended-host performance. The final evidence gate now also supports a bounded related-phrase vocabulary (see the local evaluation below). Hybrid candidate recall alone does not establish better final suggestions; semantic retrieval remains disabled pending validation. |
| M5 | Functional Finish/Partners controls, explicit Save/Load binding, sharing review, renewal, withdrawal, private saved/hidden leads, cancellation on account/initiative changes and a device-only public text worker. | Hosted four-flow acceptance and a permitted refreshed browser corpus. The device fallback still uses the bounded starter collection. |
| M6 | Package tests, real PostgreSQL/pgvector authorization and race fixtures, synthetic scale/model comparisons, Chrome fixture rendering and the authorized hosted preview rollout below. | Independent critical review before merge, real-user acceptance, held-out quality and hosted performance. |

The database proof used PostgreSQL 17.11 and pgvector 0.8.2 with synthetic Auth
claims. It exercises actual grants, row security, transactions and vector
operators. It is not a full local Supabase stack or Certified browser proof.
The app proof is **fixture, Chrome**: selected sharing with the keyboard, a second
entry remaining private, confirmed and inferred evidence shown separately,
360 px and 1280 px in both themes, and no horizontal overflow. It does not prove
hosted persistence. Account callback success still performs no Save or Share.

Final local verification passed `bun run typecheck` and `bun run ci` in the
implementation checkout: 129 site/catalog tests, 59 API tests, 94 app tests,
20 design-system tests and 78 harness/quality tests. Ten opt-in auth/database tests
were skipped by the aggregate suite; the separate PostgreSQL proofs above do not
turn those skips into full Supabase or hosted proof. An earlier concurrent run
hit readiness-test timeouts; the unchanged checks passed after the worker runs
finished. The canonical docs checkout separately passed `bun run guidance:check`
and `git diff --check`. No timeout or safety check was weakened.

The synthetic benchmark uses four queries, concurrency one and 1k/10k/100k
in-memory passages. It measures retrieval and ranking, not network or database
latency. `packages/api/scripts/partner-evaluation.mjs` reproduces it; its
`--semantic` option separately compares candidate recall and the final evidence
gate with the existing pinned model. Neither test meets the human-held-out or
hosted latency gates below. There is no claim of whole-network coverage.

#### Runtime and rollout boundary

- `POST /api/matching` accepts owned initiative IDs and entry revisions through
  the existing Certified session. It never accepts arbitrary private draft text
  as a network query. Private Save, Share and public directory publication remain
  separate actions. Responses use `private, no-store`.
- The public indexing job runs daily as `GET /api/project-index-refresh`, a Vercel
  Cron entry in `packages/app/vercel.json`. It acts only with `CRON_SECRET` and
  `WEAVE_INDEX_REFRESH=all-public` set, reads every listed public project, leaves
  out accounts on Certified's development and test servers (looked up through
  plc.directory) and projects that declare themselves QA or test entries, and replaces the permission set only after a complete traversal
  with every lookup answered. An operator can run
  the same refresh with
  `node packages/api/scripts/project-index.ts --refresh-all-public`.
  `WEAVE_INDEX_DATABASE_URL` belongs to a restricted job login; hosted connections
  verify the server against `WEAVE_DATABASE_CA_PEM`, and
  `WEAVE_INDEX_DATABASE_POOL_MODE` selects Supabase's transaction pooler
  ([CERTIFIED.md](../../packages/api/CERTIFIED.md#serverless-index-database-connections)). `GET /api/public-projects`
  reads the shown cards with the same login inside read-only transactions, once
  `WEAVE_PUBLIC_PROJECTS_ENABLED=true`; each function instance reads the whole
  list at most once a minute and answers searches from that copy. Before then
  it answers an empty `off` page. The explicit manifest mode
  (`--refresh <manifest> <batch>`, manifest `{version:1,generation,projects:[{uri,redisplayUntil}]}`)
  remains for scoped runs. Use `--embeddings` only with the manifest mode when
  preparing the optional local model index. Existing pinned model assets are
  checked before inference; no paid model API is added.
- The reviewed-query job is
  `node packages/api/scripts/partner-query-embeddings.mjs 10`, with
  `WEAVE_QUERY_EMBEDDING_DATABASE_URL` injected for its separate restricted login.
  It reads only bounded reviewed projections. Its result is accepted only while the same initiative,
  entry, content revision and share version remain eligible. A changed summary,
  edit or withdrawal invalidates derived vectors; expired entries cannot be
  consumed. Neither job may enable hybrid retrieval or read private owner tables.
- The website migration owner holds the applied migration history. The three
  tested candidates under `supabase/candidates/` were applied in order; see the
  exact versions below. Do not apply them again as new migrations. pgvector is
  installed in `extensions`, and the shared Platform data is preserved.
- Provision the two restricted job logins through the deployment secret store,
  with no service-role key in app requests. Deploy the API and app from the same
  tested revision. Keep `private.weave_matching_retrieval_settings.hybrid_enabled`
  false until quality review authorizes enabling it. Lexical matching and private
  saving must continue when the index or model is unavailable.
- For rollback, disable hybrid retrieval and stop the new jobs first. Revert app/API
  to the previous compatible release if needed; retain saved initiative and entry
  data. Do not drop owner tables to undo a derived index. To withdraw every public
  project, unset `WEAVE_INDEX_REFRESH` so the daily refresh stops, redeploy, then
  run `--withdraw-all`; unsetting `WEAVE_PUBLIC_PROJECTS_ENABLED` also hides the
  list. Rebuild only derived index data from a complete traversal and current
  reviewed entries; recheck permissions and versions.
- The Platform baseline consists of
  `20261105082413_weave_private_accounts` and
  `20261108031732_weave_certified_private_access`. Their exact hosted statements
  were restored to the website checkout's `supabase/migrations/` alongside the
  three new migration records. Those files still need normal review and commit;
  restoring them locally does not mean they are present on `origin/main`.
- Before broad release, prove fresh Certified signup, returning sign-in,
  private Save/Load across a redeploy, real owners sharing opposite entries,
  withdrawal and existing website/steward browser access. Record the job operator,
  permitted corpus, recovery procedure and measured behavior before activating
  jobs. These remain acceptance gates, not another authentication design.

#### Hosted preview rollout, 8 November

The user approved applying all three migrations to shared Platform and deploying
the Weave preview with semantic retrieval disabled. Platform project
`ztygpuzldujfsqrubxic` now records these migrations (versions use 9 November UTC):

1. `20261109045842_weave_matching`
2. `20261109050006_weave_project_index`
3. `20261109050112_weave_matching_vectors`

[Weave preview](https://weave-private-preview.vercel.app) was initially served by
Vercel deployment `dpl_CXgSGavfzj27HpJ2uqxQyTedGNeW`. It includes the functional matching
flow and development banner. The release used the reviewed implementation
working copy, not a merged commit. The preview project's stable alias uses
Vercel's production target; this is not the Funding Commons production project.
The Certified bridge was not redeployed.

Hosted checks established:

- Before/after hashes and counts match for both existing initiatives, the existing
  need and offer, and all four email records. A final check after the test below
  matched too. No account email migration or merge was performed.
- A rollback-only transaction against actual hosted roles passed private
  Save/Load, private-by-default entries, selected sharing, two-owner isolation,
  counterpart retrieval, withdrawal and missing-session denial. It used synthetic
  Auth records and rolled back all test records. This proves database behavior,
  not Certified signup, PostgREST session handling or browser persistence.
- The deployed health endpoint returns 200. The account endpoint reports real
  Certified authentication available, a signed-out user and no initiatives,
  with `private, no-store`. A **preview, Brave** accessibility snapshot confirmed
  the home page and banner. Browser reconnections prevented completing the
  additional rendered checks; the earlier fixture responsive proof remains
  separate. The local modern-web-guidance cache was unavailable, so this check
  used repository guidance without refreshing the package.
- Vercel completed app/API builds and 94 app tests. The full API suite and CI
  evidence remain the local results above. The explicit install used Bun 1.4.2
  with the frozen lockfile; Vercel's function-packaging phase separately reported
  its bundled Bun 1.4.4. The deployment requested Node 24.
- `private.weave_matching_retrieval_settings.hybrid_enabled` is false. Both job
  roles remain without login credentials; no scheduler or permitted live corpus
  is configured. Lexical matching between reviewed shared entries is available;
  this is not a claim of live Certified-network coverage or validated AI quality.

The prior compatible preview deployment is
`dpl_6A1eaFc48CcmdddstHkeXNusUruP`. It is the application rollback target; retain
the additive database schema and saved records. No new database backup was
created by this rollout, and restoring a shared Platform backup is not the
routine application rollback. Security advisors reported no new matching-related
warning or error; private tables intentionally use RLS without client policies.
Fresh/returning Certified browser acceptance and the quality/performance gates
below remain open. No additional sign-in is introduced by matching.

The subsequent acceptance pass found the stable preview alias on
`dpl_ykn9ctFtKvsZbopsC4GgausFL511`, following the separately authorized banner and
full-width hero update. Vercel reports the build READY on the same preview
project. Its artifacts retain the account, sign-in and matching functions, and
the served app retains private Save, selected Share and Withdraw controls.
The signed-out account response reports Certified mode with no private records;
a cookie-free same-origin matching POST returns `401 sign_in_required` with
`private, no-store` and `Vary: Cookie`. The newer build has no Git source in the
connector response and an empty health commit field. Independent archive
comparison nevertheless established that the two uploaded overlays differ only
in four app/layout and design-system files; their authentication and matching
source is byte-identical. The current overlay digest is
`eb18f60893aa8d535feefb91ece3cec1c9f24263`.

Brave became visible after the user reconnected it, but browser navigation and
tab selection still timed out. At the user's request, validation moved to the
Codex in-app browser, where preview Settings opened successfully. Choosing
Certified sign-in with the optional email blank reached the stable authentication
bridge, which returned `sign_in_failed` before showing Certified. Bridge logs
confirm an interaction failure but do not record a sufficiently specific cause.
This is an authentication acceptance blocker; fresh signup, authenticated
matching and persistence across an app redeploy remain unverified in this pass.

A diagnostic-only bridge patch is implemented in
`packages/api/src/certified/{adapters,bridge,operations}.ts`, with regressions in
`certified-operations.test.ts`. It records fixed failure stages/categories,
bounded HTTP status and allowlisted OAuth error codes, never raw exceptions,
provider descriptions or request contents. The API suite passed 62 tests with
10 opt-in skips, typecheck passed, and independent review approved the final
patch for one controlled reproduction. After explicit user approval, bridge
deployment `dpl_rXuq9bikKxQPJXvNRCBLkgcmXZKP` became READY at
`auth.regencommons.com`. It layers only the four reviewed files over the previous
bridge release; the diagnostic archive SHA-1 is
`9beac4fd2ea67ed35fef96f458b629ecf430be8f`. The remote build passed typecheck and
all six diagnostic tests. The deployed runtime reports Node 26 despite the
deployment request specifying Node 24; the version mismatch remains to resolve.

The controlled **preview, Codex in-app browser** retry reached Certified's account
selector and then its email screen. The bridge recorded an interaction 303,
discovery/key responses of 200 and no start-failure event for that attempt.
No account code was requested by the agent. The user was handed the browser for
fresh signup and consent. This establishes that sign-in initiation worked after
redeployment, not that the original failure's cause was found or fixed. Callback,
private Save/Load and matching acceptance still await the authenticated test.

Two subsequent attempts exposed expiry behavior. The first returned Certified's
`access_denied` timeout. On the next, the user completed authorization and the
bridge's Certified callback returned 303, followed by its OIDC interaction and
authorization redirects. Supabase then returned `bad_oauth_state` with
`OAuth state has expired`, redirecting the browser to `http://localhost:3000/`,
where the connection was refused. Bridge initiation at 06:51:34 UTC and callback
at 06:56:59 UTC on November 9 span about 5 minutes 25 seconds. This confirms an
expired Supabase flow and an unusable error destination, not a successful Weave
session or a private-data failure. Do not reuse that callback or weaken state
validation. Start the next attempt from preview Settings when the user is ready,
so browser handoff time does not consume the authentication window. Before
release, replace the shared project's localhost fallback with an agreed hosted
recovery destination, assess effects on its other consumers, and prove expiry
recovery without losing the person's local initiative draft. The shared Site URL
has not been changed during this investigation.

The next user-started attempt failed before reaching Certified. The deployed
observer recorded `certified_start_failed`, stage `authorize_redirect`, category
`validation_failed`. In the current implementation that stage identifies the
optional-email redirect guard. Read-only inspection of Certified's live discovery
document in the Codex in-app browser confirmed issuer `https://certified.one` and
authorization endpoint `https://auth.certified.one/oauth/authorize`. The guard
accepts only the issuer-host authorization endpoint, so it rejects the currently
published endpoint when handling an email hint. Repair the exact endpoint
allowlist while preserving the identity issuer check and rejecting credentials,
fragments, unexpected hosts and paths. This is separate from the expired-state
failure; neither private persistence nor fresh signup acceptance is proven yet.
The endpoint correction passed 62 local API tests with 10 opt-in skips and
passed typecheck. Independent review found no remaining blockers after 10 focused
tests and 10 additional malformed-URL probes. With user approval, Vercel deployed
the correction as `dpl_6FYn7Bd4uQLhTFbmVbwLKwshgnVy` and assigned it to
`auth.regencommons.com`. The release archive SHA-1 is
`734f11c4280af91203c62acd2e0760b9616c009f`. The build passed typecheck and all 13
sign-in and bridge operation tests. The previous diagnostic release
`dpl_rXuq9bikKxQPJXvNRCBLkgcmXZKP` is the rollback reference.

In the **preview, Codex in-app browser**, entering a synthetic email in Weave
Settings and choosing Certified sign-in reached Certified's “Enter your code”
screen at the published authorization endpoint. The new bridge logged a 303
interaction response. The synthetic test stopped at the code screen. The runtime
again reported Node 26 despite the Node 24 deployment request. The expired-state
fallback to localhost remains open.

A subsequent **preview, Codex in-app browser** test used the email field and a
real Certified sign-in. Weave displayed “Signed in with Certified” on return.
The test used Weave's device backup step, checked a synthetic initiative with
empty needs and offers, and saved it using “Save checked card privately.” After
starting a blank device draft and refreshing Settings, the account list still
showed the saved initiative. Explicit Load restored it to the device draft and
Weave displayed “Checked card saved” in the same session. This verifies the email
sign-in return and private Save/Load on the deployed release. Fresh signup,
sign-out and return, persistence across a subsequent redeploy, and authenticated
matching remain separate acceptance checks.

No signing keys, provider configuration or Platform initiative data were changed
by this diagnostic deployment. The previous bridge deployment
`dpl_HPfTSEGurknuYEr8tpxECZ2Fzvrx` remains the rollback reference.

Independent review also found that signing out clears the current tab but does
not immediately clear already-rendered matching results in another open tab.
Subsequent requests remain database-authorized. Add cross-tab session invalidation
and verify it with a delayed-response and two-tab test before the functional
handoff. This is a source-level finding, not a completed browser reproduction.
Earlier database and fixture evidence remains distinct from browser proof.

#### Quality and performance proof

**Local implementation, 11 November 2026.** The shared browser/API matcher now uses
`partner-concepts-v2`: supported word overlap plus a bounded English vocabulary of
related activities. Public index text includes these phrases while evidence remains
verbatim. A versioned projection is applied by the next refresh, since each daily
all-public refresh is a new generation; neither production refresh nor semantic
retrieval was enabled by this change. Private queries
remain on-device, within the existing 80-project snapshot. Shared-entry SQL retrieval
is unchanged. See the [evaluation protocol and recorded fixture results](../../packages/api/evaluation/README.md)
for reproducible development/held-out runs, independent-review preparation and the
actual local PostgreSQL retrieval check. Independent code review added clause-boundary,
reordered-evidence and activity-list regressions, and opaque reviewer worksheet IDs.
The already-reviewed holdout retains the recall gains after these fixes; this rerun
is regression evidence. Shared fixture/vocabulary authorship prevents an independent
quality claim. Human judgments on permitted real records, broader coverage and hosted
checks remain open.

- Build a labeled set of at least 20 needs and 20 offers in each of art, software,
  research and place-based work, using permitted real passages plus synthetic
  failure cases. Reserve a held-out portion before tuning. Include sparse
  descriptions, language differences, one-way fit, no-match queries and explicit
  incompatibilities. Report annotation disagreement and abstentions.
- Measure candidate recall separately from top-five relevance, for each direction,
  domain and evidence kind. Report missing evidence and coverage; do not treat
  ranking quality as proof of whole-network coverage. Proposed target: at least
  80 percent relevant returned top-five suggestions per domain/direction on
  held-out queries with known relevant candidates, without filling empty slots
  with weak matches. Zero unsupported confirmed-need/offer assertions and zero
  privacy leaks in the acceptance set are required. Numerical relevance targets
  remain test targets in the decision register, not claimed results.
  Agree a recall floor from the labeled corpus before tuning; a high precision
  score obtained by returning almost nothing is not sufficient. Enable a semantic
  or local reranking path only with recorded improvement over the baseline and
  an explicit account of regressions by domain/direction.
- Benchmark representative corpora of 1,000, 10,000 and 100,000 passages, multiple
  entries per initiative, and concurrent requests on the intended hosting tier.
  Synthetic scale tests do not establish real retrieval quality. Report p50/p95
  end-to-end latency, database retrieval time, query embedding time, first model
  download/init, memory, transfer bytes, index size and refresh lag separately.
- Initial service target: first useful results within 2 seconds at p95 for an
  already shared/indexed entry on the documented test connection and load.
  Measure newly shared entries and server cold starts separately; return lexical
  results while embeddings are pending. Optional local refinement gets a 3 to
  5 second budget and cannot block baseline results. Test a mid-range phone and
  desktop, warm/cold caches and a no-WebGPU/no-model path. These are budgets to
  validate, not measured guarantees. The model shortlist and batch size remain
  adjustable without changing the privacy or evidence contract.
- Keep operational diagnostics to timings, counts, versions and stable error
  codes; exclude private text, source contact details, credentials and query
  embeddings. Opt-in local-run metadata follows the AI ledger policy. A scheduled
  job runtime is selected from measured batch duration/memory and the existing
  hosting limits; no new host or always-on GPU is assumed.

#### Release acceptance to revisit

- [ ] Two different Certified identities link their own projects. A publishes a
  need, B publishes a compatible offer, and each sees the exact supporting pair.
  Add reciprocity and verify both explanations; one direction remains useful
  without it. Keep a second entry unpublished and prove it is not exposed.
- [ ] A sees an external project's relevant capability for its need and a
  potential use of its offer, without the project joining Weave. Source passages,
  dates, inference labels and unknown availability are visible. No source text
  silently becomes an owner-confirmed entry or funding eligibility evidence.
- [ ] Closing, withdrawing and expiring a listing, and editing a team-draft
  entry that is published, invalidate affected results; stale workers, caches, retries and old vectors cannot restore
  them. Source updates/deletions follow observed refresh with visible lag.
- [ ] The four first/returning flows preserve the device draft, a group's team
  draft, entry IDs, published listings and the device shortlist through
  sign-out, sign-in and an app/bridge redeploy. Callback success alone still
  publishes, saves or loads nothing.
- [ ] Tests reject outsider writes, guessed IDs, revoked sessions and direct
  database access to private records. Public snapshots contain only permitted
  public evidence; a private query never silently leaves the device.
- [ ] Quality, performance and accessibility evidence is recorded. Render the
  functional screens at 360 px and 1280 px, both themes, with keyboard access and
  the five-minute review. Label each proof `fixture`, `local Supabase`, `preview`
  or `production` and name the browser; fixtures cannot satisfy hosted gates.
- [ ] The handoff links this section, the four flows, API/error contracts,
  evidence labels, working preview, test fixtures and remaining launch blockers.
  Claude can improve layout, copy and interaction while preserving these rules.

The preview handoff covers the behavior already available for design. Upstream
creation, verified links, workspace grants and first-release public support
listing publication follow the
[project integration target](#certified-project-integration-target). Introductions,
emails, paid membership, scheduled pulses and partnership eligibility scoring
have separate scope and release checks.

## 8. Places and geodata (R4, R17, R18)

- Bioregions, subrealms, realms: One Earth Bioregions 2023 (185 bioregions nested in 52 subrealms and 14 realms, built from the 2017 ecoregions and extended over coastal waters). The shapefile is obtained through One Earth's dataset request form and is licensed CC BY-NC 4.0 with a required citation; that fits a non-commercial commons but rules out paid platform tiers built on it. Fallback and finer unit: RESOLVE Ecoregions 2017 (846 ecoregions, CC BY 4.0).
- Watersheds: HydroSHEDS HydroBASINS (Pfafstetter levels 3, 5, 6 and 7). HydroBASINS is not CC BY: it is covered by the WWF HydroSHEDS version 1 licence agreement, which allows use inside derivative works (commercial included) but forbids redistributing the data as a standalone product and requires the licence notice and citations. BasinATLAS carries the same basin geometry under CC BY 4.0 at the cost of larger files, so the import script supports either source. Basins carry no names; the platform shows the river name from the nearest named river in OpenStreetMap, the Wikidata basin label where one exists (property P4614), and lets communities name their basin as a commons contribution, storing the label with its source.
- Countries and admin fallbacks: Natural Earth 1:10m (public domain). GADM is not used (no redistribution, non-commercial only). Optional national precision later: USGS Watershed Boundary Dataset (public domain), Canada's drainage areas (Open Government Licence), Copernicus EU-Hydro.
- Territories: Native Land Digital territories, languages and treaties shown as an acknowledgement layer only, fetched live through their keyed API under the 2025 Data Sovereignty Treaty terms (non-commercial, no storage or redistribution, credit required, boundaries disclaimer), never persisted on records.
- Storage: validated and subdivided geometries (`ST_Subdivide`) in `weave.places`, with simplified display copies; expected 2 to 4 GB in PostGIS, which needs Supabase Pro (8 GB included); while on the free plan's 500 MB, Phase 0 stores only place references and simplified display geometries, and assignment runs in the browser (below); place lookups cost single-digit milliseconds after subdivision.
- Assignment: one RPC `weave.places_for_point(lon, lat)` doing point in polygon per layer with a nearest-neighbour fallback within 25 km for coastal points; results cached on `initiative_places` with dataset versions for provenance. In-browser fallback for private drafts: simplified, quantised TopoJSON of bioregions (about 1 to 3 MB compressed) and level 4 or 5 basins globally, with level 6 and 7 loaded per continent on demand, using a bounding-box index and Turf.js point-in-polygon; served as part of the app with the attribution block, never as standalone downloads.
- Named-place resolution: Nominatim (OpenStreetMap, attribution required, one request per second, no autocomplete) through the server with caching; a self-hosted Photon or a paid geocoder if autocomplete is wanted; Who's On First for coarse place to centroid. Users pick a suggestion or drop a pin; "global" skips geocoding.
- Attribution block on the places pages and the API: One Earth citation; RESOLVE CC BY 4.0; the HydroSHEDS licence statement with Lehner, Verdin and Jarvis (2008) and Lehner and Grill (2013); "Made with Natural Earth"; OpenStreetMap contributors (ODbL); Native Land Digital credit and disclaimer.
- Reference places get their own identifiers (`orn:oneearth.bioregion:<code>`, `orn:hydrobasins.lev06:<id>`) so initiatives, needs and opportunities on different nodes can reference the same place without copying geometry.

## 9. Pulse and email (R23, R24)

**Decided ([D50](open-decisions.md#for-the-builders), the user, 28 November 2026):** a pulse belongs to a linked project with listings currently published, and it is built only from public data, so it tells the subscriber nothing the public listings and the funder catalog do not already show.

- Subscriptions: one row ties one confirmed email address to one project link (`weave_workspace.project_links`), with a frequency (weekly, every two weeks or monthly). Only someone who can publish for the project subscribes: the Certified DID that owns a personal project's repository, or an editor or admin with a Weave grant for a group project, the same authority `support_command` checks. The address is typed by the subscriber and confirmed through a link that expires after 24 hours; it is never read from Certified, the session or the account. It lives in `private`, is used only for pulses and is deleted on unsubscribe. A subscription lapses when its subscriber can no longer publish for the project, and goes with the project link. For a group project Platform cannot see a Certified membership end, so each signed-in look at the project refreshes the subscriber's checked date, Certified saying they have left suspends their grant as publishing does, and a group subscription not checked for 90 days lapses (the user kept 90 days, 28 November 2026). The daily run deletes lapsed and expired ones, so deletion can follow by up to a day. Confirmation emails are capped at five an hour per person, three a day per address and a hundred an hour in all, counted by a keyed digest of the address. One subscription per person per project.
- Composer: a Weave API function on a Vercel cron every Monday 07:00 UTC, guarded by `CRON_SECRET`, since the listing ranking and the fund search it reuses already run there (a Supabase Edge Function would copy them), enqueues one `private.weave_pulse_outbox` row per confirmed subscription that is due and whose project has at least one published listing, and skips empty weeks. The rendered payload holds only public data: new partners for the project's published listings since its last pulse (max 3, from the listing search that answers `listing_search` today), funding opportunities closing within 21 days that fit the project's public themes and places (max 5, from the funder catalog's fund search), and the one-tap "still accurate" link (a signed token for that subscription and pulse). Needs in the same basin or bioregion wait for the place layers (D20), and recipes for R21.
- Still accurate: the link records the date the project confirmed its listings, for the listings that were in that pulse and are unchanged since. It never publishes, edits or withdraws anything, and a listing nobody confirms stays public (deleting never withdraws, D49). Your Initiative and the public listings read may show the date.
- Links and tokens: Platform stores only the SHA-256 of each token. The confirmation token is random and sent once. The unsubscribe and "still accurate" tokens are HMACs under `WEAVE_PULSE_TOKEN_KEY`, which Platform does not hold, so every email carries working links without Platform storing them. The unsubscribe token covers the address too, so an earlier mailbox cannot unsubscribe a new one, and after a change of key the run stores the new digest before sending. A send with no answer from Resend may have arrived, so it is marked unknown and never sent again. Weave's pages take the token in the address's fragment, which no server receives, and act only when their button is pressed, so a mail scanner opening a link does nothing. The `List-Unsubscribe` address carries the token in its query, for a mail client's one-click POST (RFC 8058); `/api/pulse` takes that POST with no origin and does nothing on GET.
- Roles and settings: the signed-in commands and the email links run through the workspace runtime (`weave_workspace.pulse_command`, `pulse_confirm`, `pulse_unsubscribe`, `pulse_accurate`). The daily run connects as its own login holding only `weave_pulse_job`, through `WEAVE_PULSE_DATABASE_URL`, the only role that reads an address in bulk. It prunes whenever that login is set, so addresses are deleted on time with sending off; with sending off, a subscriber can still see and end their subscription. Sending needs `WEAVE_PULSE_ENABLED=true`, `WEAVE_PULSE_TOKEN_KEY` (32 bytes or more, base64), `WEAVE_RESEND_API_KEY`, `WEAVE_PULSE_FROM` and `WEAVE_APP_ORIGIN`; without any of them nothing new can be asked for and the run only prunes. The email links work whether or not sending is on, so an address can always be removed.
- Sender: a Weave API function `outbox-send`, on the cron after the composer, claims rows with a lease, renders React Email templates, calls Resend `/emails/batch` in groups of 100 with `Idempotency-Key = outbox.idempotency_key`, records `provider_message_id` or a fixed failure code, and retries up to three times over 24 hours (the website's retry rule).
- Deliverability: send pulses from `mail.regencommons.com` (new verified subdomain), website/steward auth mail remains separate; Certified owns Weave sign-in messages, with DMARC on the root; disable click tracking on transactional mail; `List-Unsubscribe` and `List-Unsubscribe-Post` headers on every pulse, and one-click unsubscribe needs no sign-in; the frequency is per subscription; regional pulses for stewards and funders are opt-in audiences in Resend.
- Volumes: 150 subscribed projects and 50 regional subscribers means under 1,000 pulse emails a month, inside Resend's monthly free allowance. Publishing and team drafts send no Weave email. Future opted-in notifications contribute to sending limits; do not infer contact addresses from authentication. Move to the USD 20 Pro tier when daily sends approach 100 or before a large public invitation.

Build steps for the project pulse, each a pull request with its own proof. Subscriptions hold email recipients, so steps 2 and 3 are in the critical tier: every touched line read, failure paths proven, and a second review before merge.

1. Record D50 in the plan. Done 28 November 2026.
2. Platform, in the website repository: the subscriptions table and `private.weave_pulse_outbox`, a `pulse_command` that only the workspace runtime runs (subscribe, confirm, change frequency, unsubscribe, list one's own), the publish-authority check, and the listings' confirmed date. Its suite proves the refusals for someone who cannot publish, an expired or reused confirmation, unsubscribe deleting the address, the lapse when authority ends, the cascade with the project link, and that an unconfirmed listing stays published.
3. Weave API: subscribe, confirm, frequency and one-click unsubscribe endpoints; the composer and the sender behind `WEAVE_PULSE_ENABLED`, off by default; Resend calls tested against a fixture, including retries and idempotency.
4. App: a Weekly Update control beside the project's Public Listings, shown to people who can publish for it, with a labelled email field, the confirmation state, frequency and unsubscribe; the privacy page and VOICE follow.
5. Before turning it on: the sending subdomain verified in Resend (its DNS records), a Weave Resend key in Vercel, the Platform apply, and the second review. The first pulses go to the team's own projects, and delivery outcomes are checked before anyone else can subscribe.

## 10. Interoperability (R29 to R32)

### 10.1 Identifiers and hashes

Every public record gets `rid = orn:regencommons.<type>:<uuid>` for `initiative`, `need`, `offer`, `recipe`, `program` and `place`, and `content_sha256` = SHA-256 of the RFC 8785 canonical JSON of its public representation, recomputed by trigger on change. The public HTTPS URL of each record is a second valid RID. The `orn:regencommons.*` types are proposed to the RID registry by pull request.

### 10.2 Murmurations

A Vercel function renders each consented public initiative as a Murmurations `organizations_schema` profile and each consented need or offer as an `offers_wants_schema` profile (exchange type, item type, transaction type mapped from exchange terms, geographic scope from place scope, tags from themes and capital forms, `expires_at` from `expires_at`), serves them under `/murmurations/<rid>.json`, and posts them to the Murmurations index on publish, update and retraction. Inbound: the places pages can show Murmurations profiles near the place as "also in this region", linked out, not copied.

### 10.3 KOI (Knowledge Organization Infrastructure)

Phase 2: the platform acts as a KOI-net partial node (publisher). One ECDSA P-256 key pair held in Vercel secrets; node RID `orn:koi-net.node:regen-commons+<sha256(pubkey)>`; a first-contact handshake with an agreed full node (the Regen KOI coordinator run by Gaia AI, or Metagov's); then signed `NEW`, `UPDATE` and `FORGET` events for records whose `share_scopes` include `koi`, as bundles (manifest + contents) or manifest-only for large objects. Anything the platform wants from the network (funding knowledge, regional research) is pulled by polling `/events/poll`, `/manifests/fetch` and `/bundles/fetch` on a schedule. There is no official TypeScript library, so the implementation is a small module: RFC 8785 canonicalisation, compact-JSON ECDSA signing with raw `r||s` Base64 signatures, and the five request types. Withdrawal of consent emits `FORGET`. The spec is a draft, so the module is isolated behind an interface and pinned to the Python reference behaviour where the draft is ambiguous.

### 10.4 Regen Knowledge Commons

Export, never direct write. A steward can export consented records as candidate knowledge objects in the Knowledge Commons base shape (id, class, title, revision, contentDigest, sourceRefs, evidenceRefs, uncertainties, maturity, publicUseBoundary) with proposed classes `Organization` (initiative), `Place`, `FundingMechanism` (program), and a proposed new `Opportunity` class for open calls, plus `CaseStudy` for funded recipes. The export is a review bundle (JSON plus Markdown) that enters the Knowledge Commons review flow; `capitalLenses` is populated from the platform's capital forms once the Knowledge Commons pins that vocabulary.

### 10.5 Commitment pooling compatibility (R32)

Offers flagged `is_offering` carry the voucher-term fields used by Cosmo-Local Credit (unit, capacity, place, timing, restrictions, terms, redemption, complaints). Accepted exchanges between initiatives are recorded in `weave.commitments(id, offering_id, from_initiative_id, to_initiative_id, quantity, unit, terms, status in ('proposed','accepted','fulfilled','discharged'), signed_json, sha256)`, signed with platform-held keys. Nothing is on-chain. In Phase 3 a pilot bioregion can anchor fulfilled commitments to a pool on Celo through a steward-run custodial signer (the CLC core services) or members' own wallets; events carry the off-chain record hash, so no data migration is needed.

## 11. Steward desk extension (R33)

The existing desk (`regencommons.com/admin`) gains a `weave` section group using the plug-in seam already used by the membership UI: list and detail views for initiatives, needs and offers, recipes, intros, matches, pulse and challenges, each calling new RPC commands in `private` with the same shape as `membership_command` (revision, reason, request id, audit event). Steward reads use the existing `steward_read` pattern on the new tables. The desk stays on the website origin; the platform repository ships the SQL and a small UI module that the website repository imports by pull request. No new admin surface is created on the subdomain.

## 12. Security and privacy

- Content Security Policy on the app shell: `default-src 'self'`; `connect-src` limited to the app origin, the Supabase project, the model asset origin (self-hosted model files under `/models` as today, checksum-verified) and nothing else; `worker-src 'self' blob:`; `wasm-unsafe-eval` for ONNX Runtime; no third-party fonts or browser analytics scripts.
- Models and runtime are served from the app origin with pinned revisions and SHA-256 checks (the current practice), not from the Hugging Face hub at runtime.
- Write endpoints require a same-origin `Origin` header and JSON; bodies capped (64 KB; files go directly to Storage with RLS).
- Rate limits: sign-in requests throttled client-side and by Supabase; save, share and intro commands limited per account per hour in a `private.limits` table (the website's intake quota pattern).
- Secrets: provider keys, KOI private key and geocoder keys only in Vercel and Supabase secrets; a restricted Postgres role for jobs; no service-role key anywhere in app code.
- Privacy posture documented on a public page: what stays local, what is stored, what is shared where, how to retract, how to export, retention (drafts stay on the device; a group project's team draft while its workspace lasts; published listings until withdrawn, though other readers may keep copies; private saves made before DL-155 until step 7 removes them; AI ledger 24 months; outbox payloads 30 days). It also says that people who administer the database can technically read stored records under the data policy, so "Only you" describes the product, not the database.
- Abuse: honeypot fields, steward hide with reason, duplicate detection by name and link similarity when a record is shared, no public email addresses, intro relay with accept gate.

## 13. Observability and operations

The cost figures below are original planning estimates, not measured costs for
the new matching index. Section 7.6 requires indexing, storage, transfer and
runtime measurements before choosing the pilot scheduler or approving new spend.

- Metrics (R35) are computed by SQL views and shown in the desk. Weave uses the scoped PostHog Free integration below for product funnels. Error reporting uses Vercel and Supabase logs.
- Costs in Phase 0: about USD 0 per month. Vercel Hobby in the existing Regen Commons team (cron once a day, 300 s functions, non-commercial use only); Supabase free plan or the existing Regen Commons project (500 MB database, paused after 7 days without activity, no automatic backups; sharing the website's project keeps it active, and a nightly `pg_dump` from GitHub Actions to private storage stands in for backups); Resend free (3,000 emails a month, 100 a day); domain and DNS existing; geocoder free tier. Upgrades only when needed: Supabase Pro USD 25 per month for the full place layers, daily backups and branching; Resend Pro USD 20 when daily sends approach 100; Vercel Pro USD 20 per developer seat once grant money pays a builder, or when per-minute cron or longer functions are needed. Cloud AI under USD 10 per month at a 20 percent fallback rate on Haiku 5.5 pricing; optional community inference server about EUR 214 per month in Phase 2.
- Backups: Supabase daily backups (Pro); weekly export of public records to the repository as a versioned open-data release.

### Free production monitoring and PostHog funnels

The Weave production monitor runs on GitHub's standard public-repository runner every five minutes. It checks the homepage and requires `status: ok` from `/api/health`. Its optional API job fails when any application route records five or more 5xx responses or exceptions in 15 minutes. Vercel runtime logs hold the details. GitHub may delay scheduled runs and disables them after 60 days of public-repository inactivity. In practice it ran 38 times between 25 November and 11 December 2026, about twice a day, so it catches a lasting outage, not a short one. The API count covers application code that runs. The availability check also detects outages that prevent the app from running.

The database keeps minute buckets of API failures by route for seven days. Enable alerts through the Platform migration owner using `supabase/candidates/weave-observability.sql` and separate restricted write and alert-reader login roles. Configure statement timeouts and TLS with hostname verification. Set `WEAVE_OBSERVABILITY_DATABASE_URL` in Vercel production and `WEAVE_API_ALERT_DATABASE_URL` in GitHub Actions. Supply their respective root certificates as `WEAVE_OBSERVABILITY_DATABASE_CA_PEM` and `WEAVE_API_ALERT_DATABASE_CA_PEM` if needed. Enable `WEAVE_API_ALERTS_ENABLED=true` in GitHub after confirming production writes. The alert owner enables GitHub Actions failure notifications and verifies receipt. As of 11 December 2026 this path is not enabled: the candidate SQL is unapplied and the API job is skipped. The PostHog alert below is the one in use.

Product analytics uses explicit events sent through the same-origin `/api/usage`. `@weave/api/usage-contract` is the one list of what a report may hold, and the server rejects anything else. There are three kinds of report:

- **Attempt steps** for sign-in and search: a fixed event name, a random ID for the attempt, and its timing. A new attempt gets a new ID, which expires in the browser after 30 minutes. Sign-in keeps its ID in the same tab's session storage through the Certified redirect and removes it on return.
- **Visit events**: `page-viewed`, `team-save-completed`, `team-save-failed`, `listings-published`, `listings-failed` and `shortlist-added`, each with the page's route name (such as `opportunity`, or `not-found`) and never its URL or record ID. They share one random visit ID kept in the tab's session storage, which lapses after 30 minutes without a report. A visit can be followed from page to page, but not joined to another visit or to a person.
- **Browser errors** that nothing in the app caught: the error's type and up to ten minified frames (file name under `/assets/`, line, column, function name) from Weave's own scripts, sent to PostHog error tracking as an `$exception` without its message. A tab sends at most five distinct errors.

The API's `observeApi` also sends `weave-api-failure` for each exception or 5xx: the endpoint, the status, and the error's type, under a new random ID each time. It uses the same PostHog settings and runs alongside the database counter above when both are configured.

The API failure alert in use is in PostHog. The Weave project's insight "Weave: API failures per hour" counts every `weave-api-failure` event per hour. Its alert, "Weave API failures: 5 or more in an hour", is checked hourly, including the hour still in progress. It emails its subscribers when an hour goes above four, and Vercel runtime logs hold the details. This is coarser than the database path's 15-minute window: a short burst can take up to an hour to report. Add a person to the alert's subscribers in PostHog to give them the email. Until the first real failure, the alert has never fired, so nobody has seen its email arrive.

The server sends no account details, search text, initiative contents, error messages, browser URLs, referrers, cookies, or client IP addresses to PostHog. Person profile processing and GeoIP are off on every event. Weave honors Global Privacy Control and uses no PostHog browser SDK, autocapture, or session replay.

Use a dedicated PostHog Free project with no payment method; Weave's is on PostHog's US cloud. Set `WEAVE_POSTHOG_HOST` to the project's ingestion host (`https://us.i.posthog.com` for Weave's) and `WEAVE_POSTHOG_PROJECT_TOKEN` to its project token in Vercel production. Set `VITE_WEAVE_USAGE_ENABLED=true` when ready to build and release. The endpoint stays inactive without production configuration. Leave project-level automatic capture, exception autocapture and recording disabled.

Build ordered funnels from these series with a 30-minute conversion window. Attempt IDs cover one sign-in or search; visit IDs cover the pages and actions of one visit, such as describing an initiative from `new-initiative` through `needs` and `offers` to `team-save-completed`. Neither measures unique people or joins visits.

| Funnel | Events in order |
|---|---|
| Sign-in | `weave-sign-in-started`, `weave-sign-in-handoff`, `weave-sign-in-completed` |
| Funding search with results | `weave-funding-search-started`, `weave-funding-search-results` |
| Initiative search with results | `weave-initiative-search-started`, `weave-initiative-search-results` |
| Save an initiative | `weave-initiative-save-started`, `weave-initiative-save-requested`, `weave-initiative-save-accepted`, `weave-initiative-save-completed` |

Compare each search funnel with its `-empty` and `-unavailable` events to distinguish zero results from a failed search. Sign-in and save failure and cancellation events provide context for drop-off. Offline use, browser privacy protections, and interrupted requests can reduce recorded totals.

## 14. Verification

- Unit: Zod contracts, extraction merge logic, scoring functions with golden fixtures (ports of the existing `tests/matching.test.mjs`, `scoring`, `thematic-fit`, `deadlines`).
- SQL: suites run on a disposable Postgres 17 applying all migrations; policy tests for each role (anon, authenticated non-member, member, steward, owner), including that a steward cannot read a private initiative; command idempotency and revision conflicts.
- Design system: `packages/design-system/test/design-system.test.mjs` runs in CI. It covers stale tokens, the DesignMD linter, website values, contrast in both themes, raw values in CSS, undocumented or unused patterns, inventory lineage, copy rules and document links.
- AI: fixture-based schema pass, repair and latency per tier; a manual device matrix (iPhone 11 on iOS 26, mid-range Android, M-series Mac, Windows laptop with integrated GPU, Firefox desktop) recorded before each phase release.
- Browser: Playwright flows for the three steps by typing, by voice fixture and by upload fixture; matches; recipes; Certified sign-in and saving, including denied consent, expired callbacks, a mail-app round trip, full-page return and preserved drafts; accessibility checks with axe; reduced motion.
- People: one usability round with real users before 30 November, following the [testing plan](../../packages/design-system/principles/usability-testing.md); the regular rhythm is set after launch.
- Email: rendered previews of every template; a staging audience; bounce handling verified before Phase 1.
- Interoperability: Murmurations profile validation against the library schemas; KOI envelope signing verified against the Python reference implementation in CI (a tiny Python job).

## 15. Migration from the current site

1. The directory is now the app's Funding route. During Step 5, the live site's data and matching modules stay at the root and are imported by the app, with parity tests; moving them would break the still-running site. The app bundles the committed public data as hashed assets. Legacy `?fund=<id>&program=<id>` links resolve to the exact app program; unknown program IDs never substitute another call. The embedding runtime is not moved or activated by this step.
2. Local project profiles (`funding-commons:saved:v2`) are importable as a draft initiative; favourites become saved opportunity matches; notes stay local.
3. The September 2026 hub doc rows (seven initiatives, eight recipes) are imported as unclaimed records and shown in pencil; claiming requires separately verified representative authority after Certified sign-in. A matching contact email never grants ownership; claiming is outside the first private-saving build.
4. The research workflow and its tests stay as they are; only the import target changes (JSON release plus the `weave.programs` load).
5. The current Vercel project keeps serving `funding-commons.vercel.app` with a redirect to the subdomain once DNS is live.

## 16. Phase mapping

| Phase | Requirements | Infrastructure |
|---|---|---|
| 0 Seed | R1, R2, R3, R4 (in-browser place layers), R5 (basic), R6, R7, R8, R9, R10, R11, R12, R13, R14 (basic), R16, R25, R27 (visibility), R28 (open), R34, R36 to R39, R41, R44 to R47 | Agent scaffolding, React layer on the design system, Vercel project, model tiering, consent ledger, subdomain, `weave` schema v1, catalog import, Certified-only sign-in with explicit private Save/Load, hub import |
| 1 Sprout | R12 and R14 refinements, R17 (PostGIS layers), R18, R23, R24, R27 (sharing), R29, R33 (initiatives, needs, offers, pulse), R40, R42 | PostGIS places on Supabase Pro, pulse composer and outbox, Murmurations publishing, desk extension v1 |
| 2 Flowering | R15, R19, R20, R21, R22, R26, R28 (members-first), R30, R31, R33 (recipes, matching, challenges), R35, R43 | KOI partial node, knowledge commons export, funder accounts, feedback loop, metrics views, community inference option |
| 3 Tree | R32 anchoring, federation | CLC pilot, shared schema repository, multi-instance exchange |

## 17. Decisions log and open technical questions

Decided here (to be ratified by the council): shared Supabase project with a single migration owner and a `weave` schema; React plus Vite PWA; AGPL-3.0 code licence proposed; Certified-only sign-in through the server bridge (user decision, 6 November); future consented notification delivery; Anthropic Haiku 5.5 as the default consented cloud provider with Cloudflare Workers AI as an alternative; mxbai embeddings retained; One Earth bioregions (CC BY-NC 4.0, obtained by request) plus HydroBASINS under the WWF licence or BasinATLAS under CC BY 4.0 as place references.

The current list of open questions, with recommendations, is in [open decisions](open-decisions.md). When this spec was first drafted they were: (1) who administers DNS for `regencommons.com` and the subdomain CNAME; (2) whether the Regen KOI coordinator or Metagov's node is the first-contact node; (3) the One Earth dataset request and whether the non-commercial clause is compatible with any future paid tier (if not, switch the bioregion layer to RESOLVE ecoregions); (4) written confirmation from Native Land Digital if territory names are ever cached on records; (5) whether the website repository or a new shared repository owns migrations from Phase 1; (6) the Zero Data Retention arrangement with Anthropic for the organisation account; (7) the stable bridge issuer/runtime, durable auth state and key ownership for Certified-only sign-in. The website Send Email hook is not a dependency for Weave saving.
