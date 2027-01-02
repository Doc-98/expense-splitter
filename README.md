# Spesa — Expense Splitter (PWA)

A phone-installable rebuild of an old JavaFX receipt splitter. Snap a photo of
a receipt (or type items in by hand), assign who's buying what, and see a
live, real-time settle-up with everyone in your group — no app store
required.

**A note on what this project actually is.** Beyond being an app I wanted,
this is a personal experiment: my background is mostly Java, and React was
completely new to me — I've picked up enough of it to follow along, but not
enough to write it unassisted without studying the framework properly first.
I built this mostly by staying at the decision-making level — describing
what I wanted, reviewing what came back, steering — rather than writing the
code myself. Working in a framework I hadn't learned yet was deliberate on
two fronts: to see how far Claude Code could carry a project on instructions
alone, and to start picking it up along the way.

**What it does:**

- 📸 Scan a receipt (free on-device OCR, or your own Gemini/Claude/Ollama
  key), several at once if you like, or add items by hand, with live settle-up as you go
- 👥 Split a bill across anyone, including guests with no account at all
- 📱 Let everyone pick their own items off the receipt, by scanning a QR code —
  no account needed
- 💳 Front a bill with more than one payer, each with their own amount
- 🏷️ Tag bills and items by category — see not just how much you spend, but
  on what — and set a personal monthly budget per category
- 📤 Share a recap as text, PDF, or CSV — or import your history from
  Splitwise
- 📈 Track your own stats across every group you're in, even ones you've left

Nothing here is deployed for you — this is real, runnable source code you
deploy to your own free Supabase + Vercel account, so *you* own the data and
the (tiny) hosting bill. Setup takes about 20 minutes.

> **Looking for deeper implementation detail than this file carries?** This
> README is deliberately a quick, practical read — architecture notes, edge
> cases, and design rationale are trimmed to what's needed to use or extend
> the app, with longer detail tucked behind `<details>` toggles below rather
> than left out entirely. A fuller reference site (mkdocs) is a likely future
> home for the rest.

## Latest update

**Through v1.98: Web Push notifications, offline drafts & sync, per-group currencies, user time zones, shared group budgets, server-side stats, and hardening.**
The latest releases (PRs #82–#98) rounded out the core roadmap and both Wave 4 tracks:

- **Web Push notifications (PR #98).** Opt-in Web Push alerts in **Settings →
  Notifications** for new bills, recorded payments, recurring bills, and 80%/100%
  monthly budget alerts (with a per-group mute toggle in Group Settings).
  Includes private-by-default lock-screen copy, opt-in quiet hours in your
  account time zone, a 2-minute outbox debounce (`push_outbox` +
  `send-push` Edge Function), actor exclusion on group alerts, and a
  "Send test notification" button.
- **Offline drafts & atomic idempotent sync (PR #97).** Create new bills and
  record payments while offline: drafts save per user in IndexedDB (wiped on
  sign-out, with a safeguard modal for unsynced drafts), show pending/syncing/
  needs-attention states in the banner, group bill list, and payment history,
  and replay automatically without duplicates via idempotent Postgres RPCs
  (`create_bill_draft`, `create_payment_draft`) with a review queue (`SyncQueueSheet`)
  and draft editor (`DraftBillSheet`).
- **v1.94 visual QA polish (PR #96).** Cleaner mobile **Your Stats** layout
  (multi-currency summary tiles stack cleanly at 360px, single-line period tabs,
  home-currency personal budgets), aligned Group Stats shared budget nav and
  desktop 2-column grid, wider budget inputs, and 44px Settings touch targets.

- **Per-group currency & account time zones (PR #94).** Each group now carries
  its own ISO currency (admin-only change in Group Settings; default `EUR` or
  your Settings default). **Your Stats**, **Your Graphs**, and recaps keep
  totals strictly separate per currency with no mixed sums. Subscriptions now
  follow each creator's `profiles.time_zone` (auto-detected on sign-in,
  editable in **Settings → Profile**, `Europe/Rome` fallback, kept private via
  column-level grants and `get_my_time_zone()`).
- **Shared group budgets & category hygiene (PR #90).** Group admins can turn
  on shared budgets in **Group settings → Budgets** (off by default, tracked
  against the group's total spend, admin-only edits enforced by RLS, visible
  to all members when enabled). Cross-group categories merge case-insensitively
  across Your Stats and personal budgets.
- **Read-only offline PWA mode (PR #89; offline icon mirror PR #92).** Your
  groups, recent bills, balances, and stats mirror to IndexedDB per user (wiped
  on sign-out), with an offline banner showing when data was last updated and
  write controls disabled with clear messages instead of raw fetch errors.
- **Server-side stats & graphs (PRs #83, #86, #87, #91).** **Your Stats**,
  **Group Stats**, both Graphs pages, and budgets load compact per-day
  integer-cent payloads from Postgres (`get_group_stats`, `get_account_stats`)
  with shared half-away-from-zero rounding and SQL-vs-JS golden parity tests,
  plus snapshot cast guards, negative-bar clamping, sub-second `day_top`
  precision, and request-cancel guards.
- **UX polish & input/filter fixes (PRs #84, #85).** Unified `"Spesa"` header
  wordmark with a 44px tap area; deep-linkable `?section=` tabs in Settings and
  Group Settings; clickable links from Your Stats and the Guide into Settings;
  safe `BackButton` fallback when landing directly on a subpage; dismissible
  iOS Safari *Add to Home Screen* hint; fixed regex `v`-flag amount input
  validation and stale price-filter bounds hiding newly growing bills.
- **Database hardening Batches 1 & 2 (PRs #82, #93).** Explicit
  `TO authenticated` RLS policies with `anon` DML revoked, uniqueness/race
  guards, `CHECK` constraints, FK `ON DELETE` rules, a non-exposed `private`
  schema for internal `SECURITY DEFINER` helpers, same-group composite FKs and
  immutable `group_id` triggers, server-side guest `claim_token` generation,
  wider invite codes, atomic `set_bill_payers()` / `delete_recurring_bill()`
  RPCs, deterministic `.order('id')` pagination, and a pinned
  `@supabase/supabase-js` version.

**Before that: a design pass over the whole app.** Those releases established
how Spesa looks and reads, written down as a [design system](#design-system)
so it stays that way:

- **Clearer money colours and errors.** Money going out is a red and
  money coming in the brand green, treated alike; errors are a separate
  rust and always carry a warning icon, so a debt is never mistaken for an
  error. All text meets WCAG AAA contrast (7:1) in both themes, enforced
  by a test.
- **Loading and empty screens** show a faint outline of what's coming, and
  every empty screen says what to do next with a button to do it.
- **Category colours always come with their names** (on a bill's items, or
  grouped under a heading per category), an opt-in colour-blind palette,
  and pie charts that label their slices and highlight a slice and its
  legend row together.
- **Text follows your phone's or browser's text-size setting**, and every
  size, corner and gap comes from one named scale.
- **Tablets and laptops use the room**: a bill opens beside the bill list,
  and the stats and graphs pages go wide with their sections side by side.

**Before that: faster, sturdier, and easier to split a bill.** Those
releases were mostly about what happens under the hood, plus a handful of
fixes that came straight out of real use:

- **Balances and full history come from the server.** A group's balances
  are computed by one Postgres function (`get_group_balances()`) and its
  whole bill history arrives in one call (`get_group_bills()`), instead of
  the phone rebuilding both from plain selects that silently stopped at
  1,000 rows. Stats and Graphs now open instantly from a group page, filled
  from what that page already loaded; a change someone else makes patches
  just that one bill on screen rather than reloading the whole group.
- **Splitting a one-item bill** no longer means adding a second item first:
  "Split with" sits right under the amount, and double-tapping anyone
  (there, on an item, or on the bill's "Next item split with") makes them
  the only one splitting it.
- **Invite links work for people who've never opened the app** (they used
  to hit the host's 404 page), and signing in or signing up from one takes
  you straight back to the group — even when a new account has to confirm
  its email first.
- **Swipe-to-remove** follows your finger properly on bills, items, and
  payments; removing an item is a trash-can button; PDF receipts can be
  scanned too.
- **Security hardening**: nothing is callable signed out, members can only
  rename a group (not rewrite its admin), can't edit anyone else's
  membership, and the balance frozen when someone leaves is computed
  server-side. When something does go wrong, the app now says so and offers
  a way back instead of showing a blank screen.

## Contents

- [Latest update](#latest-update)
- [How it's built](#how-its-built)
  - [Project structure](#project-structure)
- [Design system](#design-system)
- [Setup](#setup)
  - [Running the tests](#running-the-tests)
  - [Resetting the database](#resetting-the-database)
  - [Migrations & Supabase branching](#migrations--supabase-branching)
- [Adding a bill](#adding-a-bill)
- [Receipt scanning](#receipt-scanning)
- [Editing items](#editing-items)
- [Who splits a bill](#who-splits-a-bill)
- [Everyone picks their own items](#everyone-picks-their-own-items)
- [Backdating a bill](#backdating-or-postdating-a-bill)
- [Settings page](#settings-page)
- [Opening animation](#opening-animation)
- [Group settings page](#group-settings-page)
- [Updates section, and the service worker](#updates-section-and-the-service-worker)
- [Offline mode](#offline-mode)
- [Push notifications](#push-notifications)
- [Add to home screen](#add-to-home-screen)
- [Currency](#currency)
- [Categories](#categories)
- [Budgets](#budgets)
- [Period-over-period comparison](#period-over-period-comparison)
- [Time period controls](#time-period-controls)
- [Spending graphs](#spending-graphs)
- [Your month](#your-month)
- [Keyboard navigation](#keyboard-navigation)
- [Subscriptions](#subscriptions)
- [What a bill row shows](#what-a-bill-row-shows)
- [Searching and filtering bills](#searching-and-filtering-bills)
- [Bill actions: deleting and sharing](#bill-actions-deleting-and-sharing)
- [Payments between people](#payments-between-people)
- [Your groups & inviting people](#your-groups--inviting-people)
- [Motion](#motion)
- [Personal spending](#personal-spending)
- [The in-app guide](#the-in-app-guide)
- [Recaps, PDFs, and CSV](#recaps-pdfs-and-csv)
- [How the data model works](#how-the-data-model-works)
- [Roadmap](#roadmap)
- [What's intentionally left simple (v1)](#whats-intentionally-left-simple-v1)
- [Security notes](#security-notes)

## How it's built

- **Frontend**: React + Vite, packaged as an installable PWA (`vite-plugin-pwa`)
- **Backend**: [Supabase](https://supabase.com) — Postgres, auth, realtime
  sync, free tier to start
- **Receipt scanning**: no server, no shared API key, no per-store parsing
  code required by default — see [Receipt scanning](#receipt-scanning)
- **Settlement**: each group's net balances come from the
  `get_group_balances()` Postgres function; `src/lib/settlement.js`
  simplifies them into the minimum number of payments to settle up

### Project structure

```
expense-splitter/
├── docs/
│   └── design-system/          # The design system as plain files — see "Design system"
├── public/                     # Static PWA assets — icons, favicon
├── scripts/
│   └── release.mjs             # Turns each merged PR into a GitHub release — see "Updates section"
├── supabase/
│   ├── migrations/             # Timestamped, additive SQL — see "Migrations & Supabase branching"
│   └── schema.sql              # The full schema in one file, for a brand-new project
├── src/
│   ├── components/             # Reusable UI pieces, one per file — *.test.jsx colocated
│   │                           #   right alongside whatever it tests, not a separate tests/ tree
│   ├── context/                # App-wide React context: auth, theme, currency (FooContext.js: context + hook; FooProvider.jsx: the provider)
│   ├── lib/                    # Pure logic and Supabase calls — no JSX in here at all
│   │   ├── settlement.js       #   the balance/debt-simplification math (see above)
│   │   ├── billCategorization/ #   sorting bills into categories (receipts.js), and guessing with AI: index.js picks a strategy,
│   │   │   └── strategies/     #     one file per provider (Claude/Gemini/Ollama) behind it
│   │   ├── bank-statement-parsing/  # same "index.js + swappable strategies/" shape, for
│   │   ├── bankStatementColumns/    #   reading bank-statement files, guessing their columns,
│   │   └── receipt-parsing/         #   and reading a scanned/photographed receipt
│   ├── pages/                  # One file per top-level route — see the <Route> table in App.jsx
│   ├── App.jsx                 # The route table itself, plus top-level providers; secondary pages are React.lazy chunks
│   ├── main.jsx                # Entry point — mounts <App>, nothing else
│   ├── sw.js                   # Custom service worker (Workbox precaching + SPA fallback + Web Push handlers)
│   ├── swPush.js               # Pure Web Push SW handlers (payload parsing, URL sanitization, notification click)
│   ├── supabaseClient.js       # The one Supabase client instance, imported wherever it's needed
│   ├── styles.css              # The app's CSS entry: the cascade-layer order plus one @import per file
│   ├── styles/                 # The app's CSS, split by area (tokens, base, layout, components/, pages/,
│   │                            #   utilities, print) — plain CSS, no CSS-in-JS, no Tailwind
│   └── testing/                # Test-only helpers (e.g. readStylesheet for tests that check the CSS)
├── vercel.json                 # Sends every path to index.html (it's a single-page app) — see "Run it / deploy it"
├── vite.config.js              # Build config, plus deriving APP_VERSION from git history
├── vitest.config.js            # Deliberately its own file, not merged into vite.config.js —
│                                #   see "Running the tests"
└── README.md
```

**Why it's flat, not feature-nested.** `components/`, `pages/`, and `lib/`
are each one wide, flat directory rather than grouped into
`features/groups/`, `features/settings/`, etc. — the "feature" a file
belongs to is encoded in its own name instead of in folder nesting
(`GroupCategoriesSection.jsx`, `SettingsLayoutSection.jsx`,
`prefetchGroupSettings.js`). That trades "everything about groups lives
under one folder" for "every file's name alone tells you what it is,
and nothing is ever three folders deep" — a real tradeoff, not a free
lunch, but one that's held up fine at this project's size; it's the kind
of thing worth revisiting if `components/` or `lib/` ever gets
unwieldy.

**Why `lib/` and `components/`/`pages/` are separate.** `lib/` is where
business logic, formatting, and every direct Supabase call live —
plain functions, no JSX, so each one is unit-testable in isolation with
nothing to mock beyond its own actual dependencies (see "Running the
tests" for exactly how). `components/`/`pages/` are the JSX layer on
top, reading from `lib/` rather than duplicating logic inline.

**How a big page is put together.** The group page and the bill page are
the two busiest screens, so each one is split the same way. The data and
keeping it current (first paint, realtime changes, resyncs, caches) is a
hook in `lib/`: `useGroupViewData.js` and `useBillData.js`. Groups of
related changes are hooks too: `useBillFilters.js` (search and filters on
the group page) and `useBillItemActions.js` (everything done to a bill's
items). Each part of the screen is its own component: on the group page
`BillSearchPanel`, `GroupBalanceSummary`, `BulkSelectBar`
and `GroupBillList`; on the bill page `BillSplit`, `BillTiles`, `ReceiptSlip`
and `ItemSheet`, which the new bill page (`NewBill.jsx`) uses too, see
[Adding a bill](#adding-a-bill). The page file itself (`GroupView.jsx`, `BillView.jsx`)
puts those together and keeps only what ties them to each other, such as
paging and selecting bills, or the bill's own payers and date. Start
reading a page there; follow a hook or component when you need its
detail.

**Why four different folders with the same `index.js` + `strategies/`
shape.** `billCategorization/`, `bank-statement-parsing/`,
`bankStatementColumns/`, and `receipt-parsing/` are this app's four
places that call out to an AI provider (auto-tagging a bill, reading a
bank statement, matching its columns, and reading a receipt). Each has
the same shape on purpose: an `index.js` that picks a strategy based on
what's configured in Scan Settings, and one `strategies/*.js` file per
provider (Claude, Gemini, Ollama) implementing the same interface — so
adding a fifth provider to any one of them, or a fifth AI-calling
feature altogether, means adding a file in a known shape rather than
inventing a new pattern. The strategies build their own prompts and parse
their own answers, but none of them calls `fetch` itself: the HTTP side —
headers, the default model per provider (`DEFAULT_MODELS`, also what
`receiptSettings.js` falls back to), a timeout on every call (a minute by
default, longer for a whole bank statement or a local Ollama model) and
person-readable errors — lives once in `src/lib/aiClients.js`
(`callClaude`/`callGemini`/`callOllama`). Its `AiProviderError` carries the
HTTP status, so a batch run like bill categorization can stop and say so on
an error that would repeat on every batch (a rejected key, an unknown
model, a rate limit — `isFatalAiError`) instead of quietly returning no
suggestions. An answer that was cut off, refused or garbled is an error too,
never "nothing found". Passing a `schema` makes the service hold its answer to
that JSON Schema (receipts do). A default model isn't saved in a person's
settings, so changing `DEFAULT_MODELS` reaches everyone who hasn't typed in
another.

**Why plain CSS files instead of CSS-in-JS or per-component
stylesheets.** Same reasoning as this app's charts being hand-rolled
SVG instead of a charting library (see [Spending graphs](#spending-graphs)) — no build-time CSS tooling beyond what Vite already
does out of the box, and one set of design tokens (`:root` custom
properties for color/spacing/type/shadows, in `src/styles/tokens.css`)
that every component shares rather than re-declaring. The CSS is split by
area under `src/styles/` and ordered with cascade layers declared in
`src/styles.css`: `tokens, base, layout, components, pages, utilities,
print`. A later layer beats an earlier one whatever the selectors'
specificity, so a page's rule never needs a longer selector to beat a
component's, and a rule only competes with the rules in its own layer. Add
a rule to the file for its area; `src/testing/readStylesheet.js` gives tests
the whole stylesheet as one text, in cascade order.
Sizes come from named scales in `tokens.css`, never literals: font sizes
from `--text-2xs`…`--text-5xl` (in rem, so text follows the browser's and
phone's own text-size setting; nothing sets a root font size), corners from
`--radius-xs`…`--radius-pill`, stacking from `--z-sticky`/`--z-popover`/
`--z-floating`/`--z-overlay`, and layout rhythm from `--space-xs`…`--space-lg`.
Component-internal padding stays on an even-pixel grid; the only odd values
are deliberate 1–3px optical nudges.

**Phones first, wider screens where it helps.** Every page is a 560px
reading column on a phone, and most stay one everywhere: forms and lists
read worse stretched. Two exceptions use a tablet's or laptop's room. The
stats pages (`.page-wide`) widen to 1000px from 768px up, and
the stats' ring and tabs (`.stats-overview`, `.stats-detail`) sit side by
side. The group page and an open bill share one layout route
(`GroupSplit.jsx`): from 1024px (`SPLIT_MEDIA_QUERY`) the bill list stays
on the left and the open bill fills the right, each pane scrolling on its
own; narrower, it renders one page at a time exactly as before. Because
the group page stays mounted while bills open beside it, it picks up
router-state notices when they arrive rather than only on mount, and only
one of the two pages renders a print recap at a time.

**Why no top-level `tests/` directory.** Every test file sits directly
next to what it tests — `Foo.jsx` → `Foo.test.jsx`,
`bar.js` → `bar.test.js` — rather than mirrored into a parallel tree.
Colocating them means a file and its test move, rename, or get deleted
together as one unit instead of two directory trees needing to be kept
in sync by hand. See "Running the tests" below for the actual testing
conventions this repo follows.

## Design system

How Spesa looks, and the rules behind it, are written down as a design
system: a brand book (voice, colour, type, spacing, shape, states, touch
targets, contrast, layout), the tokens, and a card for each component
saying when to use it and what it must never do. Read it before changing
anything a person sees.

- **In the repo:** [`docs/design-system/`](docs/design-system/). Start with
  its [`README.md`](docs/design-system/README.md) (the brand book), then
  `tokens.json` and `components/<Name>/README.md` for whatever you're
  touching. `components/bundle.css` is the component CSS as the system
  documents it; each card's `preview.html` is the example it renders (they
  expect the system's token stylesheet, so they're for reading here).
- **Browsable, with live previews in both themes:** the Spesa design
  system page on claude.ai (the link is in [`CLAUDE.md`](CLAUDE.md); it's
  private to the project owner unless they've shared it). The two are the
  same content, kept identical.
- **The app is the source of truth.** Every token is a CSS custom
  property of the same name in `src/styles/tokens.css`, and every
  component is the app's own classes in `src/styles/**`. A unit test,
  `src/lib/designSystemTokens.test.js`, fails the build if
  `docs/design-system/tokens.json` and `tokens.css` disagree on any value
  or if a token exists in only one of them; `src/lib/contrast.test.js`
  enforces the contrast rules.
- **Changing the design:** change the app, then update the design system
  (both copies) in the same piece of work: the tokens, the affected
  component's card and preview, `bundle.css`, and the brand book when a
  rule changes.

## Setup

> **Upgrading an install from before guests/multi-payer support?** That
> version restructured how `bills`/`items`/`payments` reference people (a
> new `group_members.id` instead of a raw account id) — there's no migration
> path from it; see [Resetting the database](#resetting-the-database) below.
> Every feature since then ships as a plain additive migration, no reset
> needed.

### 1. Create your Supabase project

1. [supabase.com](https://supabase.com) → New project (free tier is fine).
2. **SQL Editor** → New query → paste in the entire contents of
   [`supabase/schema.sql`](supabase/schema.sql) → run. Creates every table,
   security policy, and the profile-creation trigger.
3. **Database → Replication → supabase_realtime** → enable for `bills`,
   `items`, `item_shares`, `bill_payers`, `payments`, `group_members`,
   `categories`, `bill_pickings` — this is what makes edits show up live on every phone
   without refreshing.
4. **Authentication → Sign In / Providers** → confirm **Email** is on
   (default).
5. Once you've deployed (**"3. Run it / deploy it"** below): set
   **Authentication → URL Configuration → Site URL** to your deployed app's
   URL, and add
   `your-deployed-url/**` under **Redirect URLs** on the same page (it
   covers `/reset-password` too). Both matter — Supabase rejects a redirect
   target that isn't on this allowlist. Emailed links for someone who
   opened an invite first (a new account's confirmation, a magic link)
   redirect to that invite's own page, and password resets to
   `/reset-password` — skip this and "forgot password" breaks silently,
   and an invite opened in a different browser than the one that asked
   for the email lands on the groups list instead of the invite.

### 2. Get your API credentials

**Settings → API** → copy **Project URL** and **anon/public key** (safe to
expose in frontend code — every table is locked down by `schema.sql`'s RLS
policies, not by hiding this key). Copy `.env.example` to `.env`:

```
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```

### 3. Run it / deploy it

```bash
npm install
npm run dev
```

Deploy to [Vercel](https://vercel.com) or [Netlify](https://netlify.com)
(both free): push to a GitHub repo → import it → build command `npm run
build`, output dir `dist` → add the two `VITE_SUPABASE_*` env vars in the
host's dashboard → deploy → paste the resulting URL into Supabase's **Site
URL** setting so magic links redirect correctly.

It's a single-page app: every path (`/join/…`, `/claim/…`, `/groups/…`)
is the same `index.html`, routed in the browser. `vercel.json` (Vercel) and
`public/_redirects` (Netlify) tell the host so — without them, opening an
invite link on a device that has never loaded the app gets the host's own
404 page. (A device that *has* loaded it was fine, which is why this went
unnoticed: the installed service worker answers every navigation with
`index.html` itself.) `vercel.json` leaves `/assets/` out of the rewrite, so
a missing script still fails as a 404 rather than coming back as HTML.

### 4. Install it on a phone

- **iOS Safari**: Share button → *Add to Home Screen*
- **Android Chrome**: menu (⋮) → *Install app* (or it'll prompt automatically)

It now behaves like a native app icon — full screen, no browser bar.

### Running the tests

```bash
npm test             # runs the whole suite once
npm run test:watch   # re-runs on file change, for working on one thing
```

[Vitest](https://vitest.dev), no separate config beyond `vitest.config.js`
(deliberately its own file, not merged into `vite.config.js` — that one's
VitePWA plugin generates a service worker on every build, which a test run
shouldn't pay for). `npm run lint` (oxlint with `--deny-warnings`, so a
warning fails it just like an error — keep it at zero), `npm test`, and
`npm run build` all run on every push/PR via `.github/workflows/test.yml` — no Supabase project or
any other secret needed for any of the three.

Tests are colocated next to what they test (`src/lib/*.test.js` for pure logic and `src/components/*.test.jsx` / `src/pages/*.test.jsx` with React Testing Library + jsdom, wired via `src/testSetup.js`).

For the full testing cookbook — mocking Supabase query chains, lib boundaries, realtime channels, browser APIs, and what patterns to copy when adding a new test — see [`docs/testing.md`](docs/testing.md).

### Resetting the database

Only relevant to the guest/multi-payer schema change flagged above — skip
this on a fresh project, or when picking up a routine feature update (those
are plain additive migrations; see each one's file under
`supabase/migrations/`). Run this in the SQL Editor, then run the entire
`schema.sql` file again. Only removes this project's own tables/functions —
never touches the `public` schema itself or Supabase's default permissions
on it.

```sql
drop schema if exists private cascade;
drop function if exists public.get_group_stats cascade;
drop function if exists public.get_account_stats cascade;
drop function if exists public.get_group_bills cascade;
drop function if exists public.get_group_balances cascade;
drop function if exists public.process_due_recurring_bills cascade;
drop function if exists public.delete_recurring_bill cascade;
drop function if exists public.set_bill_payers cascade;
drop function if exists public.set_items_aside cascade;
drop function if exists public.bring_items_back cascade;
drop function if exists public.turn_into_payments cascade;
drop function if exists public.turn_into_bills cascade;
drop function if exists public.add_import cascade;
drop function if exists public.undo_import cascade;
drop function if exists public.get_or_create_guest_claim_token cascade;
drop function if exists public.set_group_budgets_enabled cascade;
drop function if exists public.is_group_admin cascade;
drop function if exists public.set_member_avatar cascade;
drop function if exists public.remove_group_member cascade;
drop function if exists public.transfer_admin cascade;
drop function if exists public.delete_all_group_bills cascade;
drop function if exists public.delete_group cascade;
drop function if exists public.delete_guest_permanently cascade;
drop function if exists public.claim_guest_profile cascade;
drop function if exists public.get_claim_preview cascade;
drop function if exists public.get_claim_people cascade;
drop function if exists public.get_picking cascade;
drop function if exists public.start_picking cascade;
drop function if exists public.add_to_picking cascade;
drop function if exists public.stop_picking cascade;
drop function if exists public.set_pick cascade;
drop function if exists public.set_picking_done cascade;
drop function if exists public.settle_left cascade;
drop function if exists public.get_usual_for_everyone cascade;
drop function if exists public.get_unfinished_bills cascade;
drop function if exists public.open_pick_link cascade;
drop function if exists public.claim_pick_link cascade;
drop function if exists public.pick_by_link cascade;
drop function if exists public.finish_by_link cascade;
drop function if exists public.leave_pick_link cascade;
drop function if exists public.join_group_by_code cascade;
drop function if exists public.set_group_currency cascade;
drop function if exists public.get_or_create_personal_group_with_currency cascade;
drop function if exists public.get_my_time_zone cascade;
drop function if exists public.set_profile_time_zone cascade;
drop function if exists public.create_group cascade;
drop function if exists public.get_or_create_personal_group cascade;

drop table if exists bank_import_drafts cascade;
drop table if exists group_budgets cascade;
drop table if exists spending_thresholds cascade;
drop table if exists departure_snapshots cascade;
drop table if exists turned_bills cascade;
drop table if exists item_picks cascade;
drop table if exists picked_items cascade;
drop table if exists bill_pickers cascade;
drop table if exists bill_pickings cascade;
drop table if exists import_entries cascade;
drop table if exists imports cascade;
drop table if exists payments cascade;
drop table if exists bill_payers cascade;
drop table if exists item_shares cascade;
drop table if exists items cascade;
drop table if exists bills cascade;
drop table if exists recurring_bills cascade;
drop table if exists categories cascade;
drop table if exists group_members cascade;
drop table if exists groups cascade;
drop table if exists profiles cascade;
```

Doesn't delete anyone's actual login (`auth.users` is untouched) — create a
fresh group and have everyone rejoin via a new invite link afterward.

### Migrations & Supabase branching

Every file in `supabase/migrations/` needs a `<timestamp>_name.sql` name
(e.g. `20260911182229_avatar_icons.sql`) — that's not just a convention,
it's what Supabase's own tooling requires to recognize a file as a
migration at all. Use `supabase migration new <name>` (or hand-timestamp
one with `date -u +%Y%m%d%H%M%S`) rather than a plain descriptive
filename. This matters more here than it would on a project actually
using [branching](https://supabase.com/docs/guides/deployment/branching):
every migration in this repo up to and including
`20260911182229_avatar_icons.sql` was applied by hand in the SQL Editor
(matching this section's own instructions above), not via the CLI, which
is exactly how the migration files ended up without timestamp prefixes
in the first place — they only got them, retroactively, once that
mismatch broke the Supabase GitHub integration's own tracked history
(see below).

**Preview branches for pull requests are a Supabase Pro-Plan feature**
([confirmed in Supabase's own docs](https://supabase.com/docs/guides/deployment#do-you-need-a-paid-plan)) —
this project stays on the Free plan, so **Automatic branching** is
switched off in the GitHub Integration settings (Project Settings >
Integrations > GitHub, in the Supabase dashboard). **Deploy to
production** stays on — that half works on every plan, and is what
auto-applies a merged migration to the live database on push to
`master`. If a "Supabase Preview" check ever reappears on a PR, that
toggle got flipped back on somehow; turn it back off rather than trying
to fix it from the repo side — there's nothing in this repo that
controls it.

#### Testing a migration locally

Since a merged migration goes straight to the live database and there
are no preview branches, a migration that touches RLS, triggers,
`SECURITY DEFINER` functions or money logic gets checked on a throwaway
local Postgres first. Production's own image, `supabase/postgres:17.6.1.155`,
is about 1.7 GB on first pull. Only Docker is needed, no Supabase CLI:

```bash
bash supabase/db-checks/run-local.sh                  # fresh install of supabase/schema.sql
bash supabase/db-checks/run-local.sh upgrade          # master's schema.sql + this branch's new migrations
bash supabase/db-checks/run-local.sh base             # master's schema.sql alone (control run)
```

`upgrade` and `base` take an optional git ref in place of `origin/master`.
For example, `upgrade a88c4c6~1` replays PR #80's migration on the schema it was written against.

- **Seed data:** `supabase/db-checks/seed.sql` seeds a few users, two groups, a removed member and a guest.
- **Cases:** `supabase/db-checks/cases.sh` holds the cases.
  - Each case runs as the `authenticated` role, the way the app calls the database, inside a transaction that is rolled back.
  - A new migration adds its cases there.
  - A `base` run should fail those new cases, which proves they test the change.
- **Result:** the script prints PASS/FAIL per case, exits non-zero on any failure, and removes its container.

This complements `src/lib/schemaContract.test.js`, which only reads the SQL text and runs in CI. This script checks what the database actually does.

## Adding a bill

Two floating buttons (`FloatingBillButtons.jsx`) sit bottom right on the
groups page and on every group page: the green **+** opens the new bill page,
the grey camera above it opens the camera first and brings the photo along. On
the groups page the + asks first, **New group** or **New bill**
(`CreateMenu.jsx`), and a new bill then asks which group it's for. On a phone
they're out of the way while you scroll down (`useTuckAway.js`), as is the
pencil on a bill, and come back on the way up and at either end of the page.
The page is `src/pages/NewBill.jsx`, at `/groups/:id/bills/new` (group already
filled in) or `/bills/new` (you pick the group).

From 1024px the buttons sit in the corner of the screen with words on them,
and go back to round while a bill is open, so they don't cover its prices. On
a computer (`COMPUTER_QUERY` in `useMediaQuery.js`: a mouse or trackpad) the
camera is an upload arrow opening a file picker, and the page has one
"Choose a file" button instead of Camera, Gallery and File.

**Dropping a receipt** works in two places: the whole right side of a group
with no bill open (`NoBillOpen.jsx`), which starts a bill, and the receipt area
of the new bill page (`ReceiptDropArea.jsx`, or `ReceiptSwap.jsx` to replace a
receipt already added). All use `useFileDrop()` in
`src/lib/fileDrop.js`, take readable files and say why they refuse
anything else; none takes one offline. `useIgnoreStrayDrops()`, mounted in
`App.jsx`, makes a file dropped anywhere else do nothing, where the browser
would otherwise open it in place of the app.

- **One question decides the rest: "How do you want to split it?"** Split the
  total (one amount, shared equally) or split by item (each item has its own
  people). It becomes a two-part switch once answered (`SplitChoice.jsx`).
  Switching never loses anything: the items wait while the total is shown, and
  the other way round a line under the receipt says how far the items are from
  the total typed before (`totalReminder()` in `splitWords.js`). With nobody to
  split with (the Personal space, a group of one) there's no question, only
  "One amount" and "List the items".
- **Four tiles** (`BillTiles.jsx`) hold category, who paid, date and note, each
  opening a drawer (`Drawer.jsx`). What's chosen there counts when the drawer
  closes, however it's closed. The date's wheel goes back 60 days and its
  calendar further. Neither goes past today; a bill already dated ahead keeps
  its day until it's changed.
- **Who paid** (`PayerDrawer.jsx`, maths in `payerSplit.js`): a tap on a face
  picks that person. "More than one person paid" gives each an amount; whoever
  has none typed shares what's left, and it can't be closed with Done, or saved,
  until it adds up to the total.
- **Nothing is created until Save.** Name, group and an amount or items live
  on the page; `saveNewBill()` in `src/lib/newBill.js` then writes the bill,
  its items and their shares with ids made on the device. If a step fails, it
  removes the bill again and shows the error, so a retry can't leave a
  half-saved or double bill.
- **After Save, the bill lands in the group's list.** Ink covers the page with
  the bill's name and total (see [Motion](#motion)), the group page opens under
  it, and the new row drops into the list while the balance rolls to its new
  value. From 1024px the bill also opens beside the list. `src/lib/addedBill.js`
  carries the bill from one page to the other; if its row isn't on the page
  shown (an older date, or filters), a message links to it.
- **Leaving without Discard keeps it.** After the phone's Back, or a bill
  tapped in the list beside it, the page reopens as it was, with **Start
  over**; a receipt added from the buttons or by dropping joins it. It's held in memory only (`newBillHandoff.js`), for the same address
  and person, until the app closes or they sign out.
- **Several receipts** (up to 10, `pickReceiptFiles()` in `receiptFile.js`) ask
  "What are they?". **One bill** reads them one after another into the same
  list, under each photo (`useReceiptScan.js`). **A bill for each** goes through
  them on the same page, one at a time: `src/lib/receiptQueue.js` holds the
  queue in memory, reads the next ones in the background, and keeps what's
  filled in on each. Group, payer and split carry over to receipts not opened
  yet. The pictures at the top (`QueueStrip.jsx`) go to any of them; a saved one
  opens its normal bill page, which `QueuedBill.jsx` wraps with the same
  pictures, the photo and the way back. Closing the app loses the receipts not
  saved yet.
- **What's saved.** There's no stored "total" or "by item": one amount is saved
  as a bill with one item of the same name, and a bill with exactly one item is
  shown as one amount. Listed or scanned items are saved as they are. A bill
  needs an amount and somebody to share it.
- **The photo stays on the page** while a service reads it and while you check
  the items (tap it for full screen). What's found so far is listed as it reads
  (`FoundSoFar.jsx`) under a sweeping light, with a running total, only to look at: the real items replace it at the end. It goes only to the service you pick, and it
  isn't kept after saving. Items get a
  category only if a group was chosen before the scan. Scans fill in items only: the bill's name is typed by you and
  the date starts as today.
- **The camera has to open inside the tap itself**, so the file input lives in
  the button, not on the page. `src/lib/newBillHandoff.js` passes the photo to
  the page in memory; cancelling the camera still opens the page, without one.
- **Offline**, the page saves a draft with one amount, paid by one person (see
  [Offline mode](#offline-mode)). Items can be listed, but saving them, several
  payers and scanning need a connection.

## Receipt scanning

Every strategy runs entirely in the browser — nothing server-side to deploy.
Keys and the default are set per person in **Settings → Receipt scan**,
stored only on that device.

There are two places to scan from. On the **new bill page** you add a photo or
file, then pick the service that reads it (`ScanServicePicker.jsx`); the last
one used is preselected and remembered as `lastScanStrategyId`, apart from the
Settings choice, which also drives bank import and automatic categories. On an
**existing bill**, the camera shown while it's edited scans with the Settings
choice straight away (`useBillScan.js`). On a bill that's one amount it then asks
whether the receipt replaces that amount, as it's usually the same purchase.

A receipt comes from **Camera** (`accept="image/*" capture="environment"`),
**Gallery** (photos only) or **File**, whose wider `accept` also admits a PDF
or a plain-text/HTML export — separate `<input>`s rather than one wider
`accept` list, since iOS drops its own Take Photo/Photo Library shortcuts
the moment `accept` includes a non-image type. `src/lib/receipt-parsing/
mediaKind.js` classifies whichever file comes back as image/document/text;
Claude and Gemini attach a PDF as a document block the same way they attach
an image, and inline plain text/HTML straight into the prompt. Free OCR
reads photos and PDFs (a PDF's own text, or its page as a picture when it's a
scan), Ollama photos only (a vision model's `images` array); both fail fast
with an actionable message on anything else, rather than mishandling it.

| Strategy | Setup | Notes |
|---|---|---|
| **Free OCR** (default) | None | Runs on-device (Tesseract.js). Best on a clear, well-lit, two-column receipt (item left, price right). |
| **Google Gemini** | Your own key ([aistudio.google.com](https://aistudio.google.com/app/apikey), free tier) | More accurate on messy or unusual receipts. On the free tier Google can use what's sent to improve its products. |
| **Anthropic Claude** | Your own key ([console.anthropic.com](https://console.anthropic.com)) | No free tier: roughly 1 to 3 cents per scan (an estimate from token prices, not measured). |
| **Local Ollama** | A vision model already pulled (`ollama pull qwen2.5vl`) | Fully private — nothing leaves your network. ⚠️ Set `OLLAMA_ORIGINS` (to this app's address, or `*`) and restart Ollama, or every scan fails with a network error even though Ollama is running fine. |

All three model-backed strategies also suggest each item's category (only
from the group's own existing list — never inventing one, and `null` when
unsure) and merge an obvious discount into the item it belongs to. Free OCR
does that only for a row with nothing but a negative price, which comes off the
item above; a discount with a name stays a line of its own, since a rule-based
parser can't safely tell which item it applies to.

**Categories follow what the group did before** (`src/lib/pastItemCategories.js`),
with nothing extra stored: a scan reads the group's latest 1,000 items that have
a category of their own. An item seen before, by name, gets the category it had
most often in its last three times, the latest one if that's a draw. That fills
a blank when the bill has no category either, so Free OCR gets categories too. It
overrules an AI service's guess only if the item had it twice while its bill
didn't. What's saved can't tell a correction from a guess nobody looked at, so one
time isn't enough. The AI services also see up to 40 of these as examples: the
names go to the service that reads the receipt, without prices or who bought
them. Imported bills, and items named after their bill (one typed amount), are
left out, since those can be a bank's text with a person's name in it.

**Readable names** (`src/lib/itemNames.js`). A scanned item keeps the receipt's
own text in `items.printed_name`, next to the name it goes by, which is the
first of these there is:

1. what the group called the same text before (`item_renames`, read by
   `itemRenames.js`; one from a bill with the same name goes before a later one
   from another shop). On a bill not saved yet these follow the group and bill
   name chosen after the scan (`useGroupRenames.js`), so one group's names never
   end up in another;
2. an AI's suggestion, marked with `items.name_suggested` until somebody keeps
   it or puts the printed text back, in the item's row or for all at once
   (`ItemNames.jsx`). One with a number that isn't on the receipt is dropped;
3. the printed text in normal capitals.

Only names a person typed, kept or put back are remembered, never a suggestion
nobody looked at. The same text is recognised whatever its capitals, accents and
punctuation, and through what OCR mixes up (0/O, 1/I/L, 5/S, 8/B), but no
further: a near miss can be another product. Department lines ("REPARTO 1",
"GASTRONOMIA") and discounts aren't remembered, as they mean something else each
time. Free OCR can't suggest names, so after it **Make names readable** asks an
AI service that's already set up (`receipt-parsing/suggestNames.js`), sending
the printed names and nothing else.

**The printed total is the check.** Every strategy returns `{ items, total }`,
`total` being the one printed on the receipt (null if it wasn't found). When
the items don't add up to it, the bill says so under its total
(`receiptTotal.js`, `ReceiptTotalCheck.jsx`): on the new bill page until they
do, on an existing bill after a scan, following the items as they're corrected. It never changes or blocks anything,
and the printed total isn't saved. An item's `total_price` is the amount
printed for its line, so 3 for 1.00 stays 1.00 rather than 3 × 0.33.

<details>
<summary>Implementation details, and adding a new provider</summary>

Photos are prepared first, on the device (`src/lib/receipt-parsing/
preprocessImage.js`). `findReceipt.js` looks for the paper on a small copy: a
big bright patch, close to a rectangle, with a crisp edge on every side. When
in doubt it finds nothing and the photo is used whole, since a wrong cut would
lose items without a word. `straighten.js` lays the piece flat, also when
photographed at an angle, and levels the print. The AI services get it in
colour with a small margin, at most 2576px long: more is shrunk by Claude
anyway, and it refuses a picture over 10 MB.

A HEIC photo (iPhone) becomes a JPEG first, for the preview as well as the
scan (`src/lib/readablePhoto.js`): by the browser if it can, else by
[heic-to](https://github.com/hoppergee/heic-to) (LGPL-3.0, about 800 KB). That
is its own chunk, downloaded only when needed and left out of the service
worker's precache, so converting one needs a connection the first time.

**Items show up while it reads.** Every strategy calls `onItems` with all the
items found so far, and stops when its `signal` is aborted (Stop, another photo,
leaving the page; a bill for each receipt keeps reading). The AI services stream their answer (`aiStream.js`, only
when `aiClients.js` is given an `onText`), and `readItemsSoFar()` takes the
complete items out of the unfinished JSON. The finished answer is still checked
as a whole, so one that breaks off is an error, never a shorter list. Free OCR
reads the picture in strips cut between two lines of print (`strips.js`), and
is done once it has the total.

Free OCR: `imagePreprocess.js` grayscales and
binarizes the receipt using a local, per-region contrast threshold (handles an
unevenly-lit phone photo better than one global cutoff) before Tesseract
runs. If the cut-out receipt gives no total, or items worth well under it, the
whole photo is read too and the better reading kept (`readings.js`).
`lineParser.js` then pairs recognized words into item/price lines by
their position on the page. It also reads quantities and weights printed on a
row of their own (`2 x 1,50`), and stops at the total. The words that mark
totals, taxes and payments are in `lineWords.js`, in five languages, matched as
whole words so that olives (`iva`) and baking paper (`carta`) stay items.

All three cloud/local strategies share one prompt
(`src/lib/receipt-parsing/extractionPrompt.js`). Adding another provider
(OpenAI, Mistral, …) means one new file under
`src/lib/receipt-parsing/strategies/` matching the existing shape (`id`,
`label`, `isConfigured()`, `parse(imageBase64, mediaType, onProgress,
categoryNames, { onItems, signal })`), listed in `src/lib/receipt-parsing/index.js`.
`spatialStrategy` (Free OCR) always stays available as the no-config
fallback.

An earlier server-side approach (a `parse-receipt` edge function calling
Claude on one shared key) has been retired: it wasn't wired up to anything,
yet any signed-in user could still call it on the project's key.

The same Receipt scan/BYOK setup also powers a second, independent feature:
guessing a category for a bill's name when
[sorting bills into categories](#sorting-bills-into-categories), no image involved.
</details>

## Editing items

A saved bill is only to look at until **Edit** (the pencil) is tapped. The same
page then turns into its form (`BillView.jsx`): its name and amount become
fields, the switch and the four tiles of the new bill page open up, and the
pencil becomes a + for items, with the camera beside it. Everything is saved as
it's changed, so **Done** only closes the form. A change that can't be saved is
put back, with the reason.

Tapping an item opens its sheet (`ItemSheet.jsx`) at any time, the same one that
adds a new item: name, unit price, quantity, category and who shares it. It
saves only what was changed, on **Done**; closing it any other way changes
nothing. So a line like "3 for €1.00" keeps its exact total while only its name
is edited. **Add another** keeps the people and the category for the next item.

Going from items back to one total sets the items aside; the total is then
shared equally by everyone who had something. Going to items again, for anybody
in the group and at any later time, brings them back as they were, and so does
adding an item or keeping both when scanning a receipt. They wait on the amount
itself (`items.set_aside`), so nothing that adds up items counts them, and they
go with it if a scanned receipt takes its place. `set_items_aside()` and
`bring_items_back()` do each switch in one step, all or nothing. If what several people paid no
longer adds up to the bill, the page says so, with **Fix it**.

The amount and price fields accept a small
arithmetic expression, not just a plain number — `2,30-1,25` saves as `1,05`.
`src/lib/parseNumber.js`'s `parseAmount()` is a hand-rolled recursive-descent
evaluator (`+ - * /`, unary minus, parentheses; deliberately never
`eval()`/`Function()`), tried only when the plain-number parse fails, and
rounds an *evaluated* result to the cent to correct binary floating-point
drift (`0.1 + 0.2` landing on `0.30000000000000004` otherwise). Kept separate
from `parseNumber()` itself, which also parses text nobody actually typed (an
OCR'd receipt line, an imported bank statement row) — there, a stray "-" from
a misread character silently evaluating as subtraction would turn a bad read
into a wrong number instead of the `NaN` that correctly flags it today. These
fields' `pattern` attribute is a permissive character allowlist for the same
reason iOS's decimal keypad gets a minus key at all: any `pattern` containing
"-" unlocks it, and — since fixing this — one wide enough to admit everything
`parseAmount` accepts, not a stricter one that would just silently block
submission of anything it doesn't recognize (comma-decimal prices included). It's one
shared constant, `AMOUNT_INPUT_PATTERN` in `parseNumber.js`, with `- / ( )`
escaped: browsers compile `pattern` with the regex `v` flag, where those are
syntax errors inside `[...]` and an invalid pattern is silently ignored
(`parseNumber.test.js` compiles every `pattern` in `src/` that way).

## Who splits a bill

Everyone's face is on the bill, with their part under it and "paid" on whoever
paid (`BillSplit.jsx`), up to six in a row, then in even rows. The bar above has
a slice per person, as wide as their part.

- **On a new bill, or one being edited,** a tap puts someone in or out: of the
  total, or of every item at once. On a new bill of more than four people, "Leave
  everyone out" starts from nobody.
- **On one item,** its sheet has the same faces, with **Everyone** and **Just
  me**. A double tap leaves only that person. An item says who shares it only
  when that isn't everyone.
- **New items** start with whoever shares the bill (`bills.default_buyer_ids`;
  everyone, if never set). The second item of a bill that was one amount starts
  with the first one's people.
- **Looking at a saved bill,** a tap on a face shows that person's part: the
  figure becomes theirs, and each item shows how much of it is. Several can be
  tapped, to see what they come to together.

Shares from an import can be uneven. They stay so until that item's people are
changed. Elsewhere (drafts, subscriptions, imports) people are picked with
`BuyerPicker.jsx`.

The figures come from `computeBillParts()` in `src/lib/billParts.js`, on top of
`computeSpendingTotals()`: the same maths as the bill row's "You lent/borrowed",
so the two always agree. What nobody shares is said under the faces. Nothing is
stored or fetched for it, so it works offline too.

## Everyone picks their own items

On a saved bill with items, **Let everyone pick theirs** opens picking
(`BillPicking.jsx`, `PickSetup.jsx`): who was there (guests can be added on the
spot), and what was for everyone anyway, ticked like last time
(`get_usual_for_everyone()`). Then there are three ways, which mix freely:

- **In the group:** `/groups/:groupId/bills/:billId/pick` (`PickItems.jsx`). A tap
  on a line puts it in your basket, and a tap on a face picks for that person.
- **By link or QR code:** `/pick/:link` (`PickByLink.jsx`), without signing in. It
  asks "Who are you?" among those who can still pick, and keeps a key on the phone
  (`spesa-pick-<link>`) so that it's known again. A signed-in member is taken to the
  page in the group.
- **By hand:** one person hands everything out on one phone.

A thing two people pick is shared; a counted one ("Beer ×6") is picked by the
piece, and what's left of it is everyone's. Each tap is saved on its own and shown
before the answer is in (`liveAnswer.js`). Changes reach the members through the
`bill_pickings` row in realtime, and a phone with the link asks every 4 seconds.

A bill goes through three phases: **picking**, **checking** once everybody is done
but something is left, and **settled**. What nobody picked is shared by everyone
from the start, so the balances always add up, and the bill asks about it
(`PickLeft.jsx`) until somebody says it was for everyone or who had it. Until it's
settled, who had what can't be changed on the bill page, its row in the group says
where it stands, and the group total, Settle up and Record a payment say that it can
still change (`UnfinishedNote.jsx`).

The rules are in the database (`private.spread_item()` and the functions around
it); `src/lib/picking.js` only says what they come to. The brief is
[`docs/brief/pick-your-own-items.md`](docs/brief/pick-your-own-items.md).

## Backdating (or postdating) a bill

There's no separate date column — `created_at` already doubles as a bill's
date everywhere (sorting, grouping, stats). Change it with the bill's Date
tile, while editing it. Keeps the bill's original time-of-day,
only swapping the calendar day, so it doesn't silently reorder relative to
same-day bills by landing on midnight.

## Settings page

Tapping your name, top right of any page, opens `/settings`: everything about
your account and this device. A group has [settings of its
own](#group-settings-page), built from the same pieces.

Both pages come in three looks, chosen in **Settings → Layout → Settings
pages** and kept per device (`src/lib/settingsLook.js`):

- **Overview** (`list`, the default): your name on top, then every section
  with a line saying how it's set now ("2 set, monthly", "Off on this
  device"). Each opens as a page of its own.
- **Strip** (`strip`): a row of names on top and the section under it. Tap a
  name, or swipe the page sideways. With a mouse the names wrap instead of
  scrolling.
- **Tiles** (`tiles`): a small picture of how each thing is, opening a drawer
  from the bottom.

`SettingsShell.jsx` draws all three from one list of sections, so a section
never knows which look it's in, and a new one is added once.
`src/lib/useSettingsPlace.js` keeps the open section in `?section=`: links and
refreshes keep working, and so do names a section used to have (`aliases`). In
Overview and Tiles, opening a section is a step in the history, so the phone's
own back closes it; in Strip, changing section takes the same place.
`src/lib/settingsGlance.js` finds what the lines and pictures say, from the
caches first; what isn't known yet is never claimed, the line then says what
the section is for. Offline, every line still unfolds to be read: each control
that needs a connection is disabled by itself, never a whole section at once.

| Section | Component |
| --- | --- |
| Profile | `SettingsProfileSection.jsx`: avatar, name, currency for new groups, time zone |
| Layout | `SettingsLayoutSection.jsx`: every choice of how things look. The made-up group, stats page and bill on top (`LayoutPicture.jsx`) turn to whatever was changed last |
| Notifications | `SettingsNotificationsSection.jsx`: see [Push notifications](#push-notifications) |
| Budgets | `BudgetsSection.jsx`: see [Budgets](#budgets) |
| Receipt scan | `ScanSettingsSection.jsx`, also `/scan-settings` |
| Groups | `SettingsGroupsSection.jsx`: a way into each group's settings, and **Keep my search and filters** |
| Help and updates | `SettingsHelpSection.jsx`, which leads to the four below |
| How to use Spesa | `GuideSection.jsx`, also `/guide` |
| What's new | `SettingsUpdatesSection.jsx` |
| About Spesa | `AboutSection.jsx`, also `/about` |
| Secret | `SecretSettingsSection.jsx`: hidden, see below |

**Sign out** is a line at the end (a button in the header in Strip), since
it's an action, not a section. It asks first (`SignOutSheets.jsx`).

The pieces the sections are made of are in `SettingsParts.jsx`: `Card` and its
lines, `Toggle`, `Segments`, `Pick` (a line that unfolds into its choices),
`NameField`, `Hold`. Use those for a new setting rather than styling one; their
CSS is `src/styles/pages/settings-parts.css`. Everything saves as it's changed,
so there's no Save button except next to a name being typed.

**The secret section.** Tapping the name **Spesa** in About seven times in a
row (at most a second between taps) adds a **Secret** page under Help and
updates, on that device only, until "Hide secret settings" takes it away. It's
the home for small extras that don't deserve a place in the everyday settings;
for now, the choice of [opening animation](#opening-animation), of how [pages
open](#motion), and of how [Record a payment and
History](#payments-between-people) look. `src/lib/secretSettings.js` counts the
taps and remembers the unlocking; until then `?section=secret` is like any
unknown section, and nothing in the app or its guide mentions it.

Signing out (`src/lib/signOut.js`) and leaving a group
(`src/lib/leaveGroup.js`, which takes the snapshot described in "How the data
model works") live in `lib/`, so every way to do them does the same thing.

Four confirm patterns, by how much is at stake (the browser's
own `window.confirm()` is never used):

- **`ConfirmSheet.jsx`** (a bottom sheet) — a plain yes/no worth a beat of
  "are you sure" but nothing more: Sign out, deleting a bill
  or a category, removing a member, undoing a payment, making someone
  admin (the one non-destructive confirm, so its button is the primary
  colour rather than the warning one). Most go through `useConfirm()`,
  which makes it `if (!(await confirm({ title, body, confirmLabel })))
  return`, read the same as the `window.confirm()` it replaced. Focus moves
  onto the sheet when it opens, and Escape only cancels the sheet, not
  whatever the page behind it would otherwise do with Escape.
- **Press and hold** (`Hold` in `SettingsParts.jsx`) — for what can't be
  undone: leaving a group, Delete all bills, Delete group. The button fills up
  while it's pressed, for 1.2 seconds, and letting go before that does nothing.
- **`TypedConfirmSheet.jsx`** (the sheet again, plus "type the exact word to
  confirm") — deleting a guest for good, and what the two deletes above ask
  instead when their button is used from a keyboard or a screen reader, where
  there's nothing to hold. Leaving asks with a plain `ConfirmSheet` then.
- The app's existing centered **`.modal-panel`** dialogs stay as they are
  for anything content-heavy rather than a confirmation as such (the
  multi-payer split, a bill's own delete-selected count).

All of them slide away as they close, through one `ref={slideAway}` on the
backdrop (`src/lib/slideAway.js`): the pop-up itself is gone at once and a
picture of it leaves, so nothing that was asked waits for the animation. A
`Drawer` waits by itself instead, since what's chosen counts when it closes.

## Opening animation

Opening the app shows its icon, then one of two animations that end on the
page: **The split** (the default: the icon fills the screen, a cut runs
through the S and the halves slide apart) or **The name** (the S leaves the
icon, the rest of the name follows, and it flies to its place in the header).
Both last about 1.2 seconds. The choice is per device, in
[Settings → Secret](#settings-page) (`src/lib/launchPreference.js`).

- **It hides real loading.** The animation holds in the middle while we don't
  know who's signed in, or while the page has a loading placeholder on screen:
  every `LoadingState` (`Skeleton.jsx`) registers with
  `src/lib/launchGate.js`, so no page needs to know about it. A page with
  something that plays only once waits for it (`onceUncovered()`). After 2.5
  seconds of the page loading it stops waiting and shows the placeholders.
- **It plays once per opening**, never when moving between pages. A refresh,
  a device set to reduce motion, and a browser that can't animate get the
  still logo and a short fade.
- **It can't trap anyone.** If an animation throws, the cover comes off as
  soon as there's a page to show, and taps reach the page the moment it
  starts to appear.

`LaunchAnimation.jsx` draws the pieces (in `<body>`),
`src/lib/launchAnimations.js` moves them with the Web Animations API, and
`Launch` in `App.jsx` decides when. `index.html` holds the same icon in the
same spot, so it's there from the first paint, and sets the theme before
anything is drawn. The name lands on `.app-header-wordmark`.

## Group settings page

The gear on a group's page opens `/groups/:groupId/settings`, in the same three
looks as [your own settings](#settings-page) and with the same shell.

| Section | Component |
| --- | --- |
| Name and currency (`general`) | `GroupGeneralSection.jsx`, with **Mute this group** |
| People (`people`) | `GroupPeopleSection.jsx`: the invite link and its QR code (`InviteLink.jsx`), members, and guests (`GroupGuests.jsx`) |
| Categories (`categories`) | `GroupCategoriesSection.jsx` |
| Subscriptions (`subscriptions`) | `GroupSubscriptionsSection.jsx` |
| Group budgets (`budgets`) | `GroupBudgetsSettingsSection.jsx` |
| Import and tidy up (`data`) | `GroupDataSection.jsx`: Splitwise, payments among your bills, sorting bills into categories, and for Personal a bank statement |
| Leave or delete (`danger`) | `GroupDangerZoneSection.jsx` |

Each section fetches its own data (`useParams()` for `groupId`) rather than
the page loading everything up front: only the open one is mounted, so it's
always current. `lib/groupRole.js` is the shared "name + is it Personal + am I
the admin" fetch for those that need to gate something.

A Personal space is only ever you (`is_personal` on the `groups` table), so
People, Group budgets and the mute aren't offered there. Members see Group
budgets once the admin has turned them on. Links to `?section=members` and
`?section=guests`, from before they were one page, open People.

In People you tap a face to see what you can do with it: the avatar, and for
the admin **Make admin** and **Remove**. A guest unfolds the same way, with
their claim link, name and **Remove**.

### Avatars in a group

In People everyone has the avatar they have in this group: the circle bills
show for them, so you can tell who's who. Tapping one lets you pick another
(`MemberAvatar.jsx`, `useMemberAvatars.js`). You can change your own and any
guest's; the admin can change everyone's, through `set_member_avatar()`. A
member's "nothing chosen" tile is their account default from Settings →
Profile; a guest's is their initial. The picker leaves out avatars someone else
in the group already has.

Two people still "look the same" when they share an icon, or have no icon
and the same initial (`lib/avatarClashes.js`). The group page then says so
in a small card with the two circles (`GroupAvatarClashNotice.jsx`), only
to someone who can fix it: the people involved, anyone when a guest is
involved, and the admin. **Pick avatars** opens People on that
person with the picker open (`?section=…&avatar=…`); × hides it on
this device until the set of people involved changes.

**Leave or delete** has three actions, not all shown to everyone: **Leave this
group** for any member of a shared one, **Delete all bills** and **Delete this
group** for the admin. Each unfolds to say what goes away, with a button to
[press and hold](#settings-page).

`delete_group()` (schema.sql; standalone migration
`20260908141045_admin_delete_group.sql`) removes not just a group's
bills, the group itself, cascading to every member, guest, category,
subscription, bill, payment, and departed member's own frozen snapshot for
it. Same admin gate as `delete_all_group_bills()`, plus one more: a personal
space can never be deleted this way (it's recreated automatically the next
time its owner opens the Personal tab, not something whose lifecycle is
managed), enforced server-side too, not just by the client never offering
the button.

## Offline mode

Spesa works offline as a PWA for both browsing cached data and queuing new
bills and payments:

- **Per-user IndexedDB snapshots & outbox** (`src/lib/offlineDb.js`,
  `src/lib/offlineHydration.js`, `src/lib/offlineOutbox.js`): IndexedDB
  (`spesa-offline` v2) stores last-seen read snapshots (`snapshots`) and queued
  offline drafts (`outbox`), both strictly keyed by `user.id`. On a cold
  offline reopen, `AuthProvider` hydrates all registered (and lazy-loaded) LRU
  caches plus any queued drafts strictly for the signed-in user before routes
  paint.
- **Offline drafts & atomic sync** (`NewBill`, `RecordPayment`,
  `SyncQueueSheet`, `DraftBillSheet`, `create_bill_draft`,
  `create_payment_draft`): in any locally cached group, new bills (title,
  amount, payer, category, date, note, split) and recorded payments
  save to the IndexedDB outbox with client-generated UUIDs and client creation
  timestamps. When connectivity returns with a live session, an app-level FIFO
  sync engine (coordinated across tabs via Web Locks and `BroadcastChannel`)
  replays drafts through atomic, idempotent Postgres RPCs — retrying transient
  network errors with exponential backoff and surfacing permanent failures
  (removed from group, deleted category/member) as **Needs attention** with
  **Save as Uncategorized & retry**, **Edit**, **Retry**, and **Discard**.
  Server-computed balances stay authoritative and note when unsynced drafts
  aren't included yet. Editing/deleting already-synced bills, `Settle up`,
  receipt scanning, imports, and Settings/Group Settings mutations stay
  online-only.
- **Offline banner & status** (`src/lib/onlineStatus.js`,
  `src/components/OfflineBanner.jsx`): `useOnlineStatus()` tracks
  `navigator.onLine` and `online`/`offline` events; `<OfflineBanner />` shows
  last-updated time, pending draft count ("View drafts"), online sync progress,
  or a persistent `.status-error` bar ("Review") if any draft needs attention.
- **Privacy on shared devices**: `signOutAndClearCaches()` wipes all in-memory
  caches, `sessionStorage` mirrors, and both IndexedDB stores (`snapshots` and
  `outbox`) before signing out (falling back to `{ scope: 'local' }` offline).
  If unsynced drafts exist when tapping Sign out, Settings confirms before
  deleting them (and offers **Sync & sign out** while online). A revoked or
  expired session on reconnect likewise wipes both stores and displays a
  generic, non-identifying notice on `/login`.

## Push notifications

Spesa supports opt-in **Web Push** notifications on desktop browsers, Android,
and iOS/iPadOS 16.4+ when installed to the Home Screen:

- **Opt-in & controls (`Settings → Notifications`)**: enable or disable this
  device, manage subscribed devices, send a test notification, toggle each of
  the 4 event types (**New bills**, **Recorded payments**, **Scheduled
  subscriptions**, **Budget alerts** at 80% and 100% monthly crossings), pick
  **Lock-screen privacy** (**Private** by default — hides bill titles,
  categories, and amounts from OS notifications — or **Detailed**), and turn on
  **Quiet hours** using your time zone from `Settings → Profile`. What to be told
  about is there once one of your devices gets notifications.
  **New bills** also covers picking your own items: when everybody has picked, and
  when somebody picked as you without signing in.
- **Per-group mute (`Group settings → Mute this group`)**: silence any shared group for
  your own account without other members or admins seeing it.
- **Calm delivery**: new bills wait in a 2-minute server outbox (`push_outbox`,
  extended up to 10 minutes while items are being added) so the notification
  carries the final title and total rather than an empty `€0.00` draft.
  Backdated/imported bills (>24 hours old) and personal-space manual bills are
  skipped. Signing out unsubscribes the current device locally (even offline)
  and deletes its server row when online.
- **Deployment setup (optional for self-hosters)**: if `VITE_VAPID_PUBLIC_KEY`
  is unset, push UI degrades cleanly without errors. To enable push on your
  Supabase + Vercel project:
  1. Generate a VAPID keypair (`npx web-push generate-vapid-keys`) and a random
     `PUSH_WORKER_SECRET`.
  2. Add `VITE_VAPID_PUBLIC_KEY` to Vercel environment variables (and local `.env`).
  3. Set Supabase Edge Function secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
     `VAPID_SUBJECT` (e.g. `mailto:you@example.com`), and `PUSH_WORKER_SECRET`.
  4. Enable the `pg_net` extension in Supabase and store `project_url`
     (`https://<project-ref>.supabase.co`) and `push_worker_secret` in Supabase
     Vault so the `dispatch-push-outbox` `pg_cron` job can wake `send-push`.
  5. Deploy the Edge Function: `supabase functions deploy send-push`. Again after
     every change to it, unless Supabase's GitHub integration is on: that deploys
     it on every push to `master`.

## Updates section, and the service worker

`registerType` in `vite.config.js` is `'prompt'`, not `'autoUpdate'` — a
newly-deployed version installs in the background but waits until
something explicitly activates it, via `useRegisterSW()`
(`virtual:pwa-register/react`). `PwaUpdater.jsx`, mounted once at the app's
root, is what actually registers the service worker on load, independent
of whether anyone ever opens Settings; `SettingsUpdatesSection.jsx` calls
the same hook again for its own local "check, then show a checkmark or a
Reload button" UI — registering twice is harmless
(`navigator.serviceWorker.register()` is idempotent), and keeps that
component self-contained. `"Check for updates"` calls
`registration.update()` to force an on-demand check rather than waiting
for the browser's own infrequent one.

`vite.config.js` compiles a custom service worker (`src/sw.js` +
`src/swPush.js`) using `vite-plugin-pwa`'s `injectManifest` strategy so Web
Push (`push` and `notificationclick`) listeners run alongside Workbox
precaching and SPA navigation fallback. `src/sw.js` calls `clientsClaim()` and
only calls `self.skipWaiting()` upon receiving a `SKIP_WAITING` message from
Settings → What's new — preserving `registerType: 'prompt'` so "Reload to update"
hands control to the new worker and triggers `controllerchange` cleanly.

`src/lib/appVersion.js` holds `APP_VERSION` and a short `WHATS_NEW` list —
read by the version chip in `AppHeader.jsx` and by the Settings → What's new
section. `APP_VERSION` ("1.\<PR number\>") is computed automatically, not
hand-maintained: `vite.config.js` shells out to `git log` at build time and
walks recent commit subjects (newest first) via
`src/lib/versionFromCommit.js` until it finds one with the " (#123)" suffix
GitHub appends to every squash-merge, then injects the result as
`import.meta.env.VITE_APP_VERSION`. That keeps the number mechanically tied
to what actually merged, instead of relying on whoever opens the next PR to
remember to bump it by hand. `WHATS_NEW` stays hand-written — summarizing
"what a human would care about" isn't something a commit subject alone can
do — so replace that list with each PR that ships something user-visible.

Every merged PR also becomes a [GitHub release](https://github.com/doc-98/expense-splitter/releases)
(`.github/workflows/release.yml`, running `scripts/release.mjs`): tag
`v1.<PR number>`, named after the PR, with that PR's new `WHATS_NEW` entries
as its notes. Entries the list already had before the merge are left out, as
they belong to an earlier release; a PR that doesn't touch the list gets "No
changes you would notice in the app." That makes the releases page the full
changelog the in-app list can't be, so write `WHATS_NEW` for each PR as its
own release notes. Releases for PRs #1–#67, merged before this workflow
first ran successfully, were written by hand from each PR's description, since `WHATS_NEW`
only started at #39 and wasn't always updated; they live in `scripts/release-history.json`, and the workflow creates any of
them that's missing (all of them, the first time it runs).

The workflow's built-in token isn't allowed to create a tag on a commit that
changes a file under `.github/workflows/` (#35, #53 and #67 so far). The script
skips those with a warning rather than failing the run. A `RELEASE_TOKEN`
repository secret (a fine-grained token for this repository with Contents and
Workflows set to read and write) is used instead when present, and can create
them: add it, then re-run the Release workflow.

## Add to home screen

`InstallPrompt.jsx`, also mounted at the app's root, shows a small one-time
shelf the first time anyone opens Spesa in a browser tab that fires
`beforeinstallprompt` (Chromium-based — Chrome/Edge, desktop or Android) —
captured instead of letting the browser show its own default mini-infobar,
and remembered in `localStorage` so it never asks twice. Safari (iOS and
macOS) never fires this event at all, so the banner simply never appears
there — no hand-rolled "Share → Add to Home Screen" instructions for it
yet.

## Currency

Each group stores its own ISO 4217 `currency_code` (defaulting to `EUR`, or
the creator's default currency from Settings → Profile when creating a new
group or Personal space). Inside any group route (`/groups/:groupId/**`),
`GroupCurrencyRoute` overrides `CurrencyContext` with that group's currency so
every bill, balance, and group stats screen uses the group's symbol. The group
admin can change a group's currency in Group Settings → **General** via the
`set_group_currency()` RPC (changing the symbol only, with no FX conversion).
Whenever cross-group views meet (`Your Stats` and personal `Budgets`), accounts with groups in more than one currency show separate
totals per currency and currency tabs — never summing across currencies.
Departed groups snapshot their `currency_code` on `departure_snapshots`.

## Categories

Every group starts with seven seeded categories (Groceries, Eating out,
Household, Bills & utilities, Transport, Health, Other). Group Settings →
**Categories** adds new ones at the end of the list; tapping an existing one
unfolds its name, color and **Delete**. Deleting
a category in use doesn't block anything — every bill/item that referenced
it just falls back to uncategorized.

A bill's category is the common case (one tap covers the whole receipt); an
individual item can override it when it genuinely belongs somewhere else.
A new bill starts with the category of the group's latest bill of the same name
(`src/lib/categoryFromLastTime.js`), filled in while
you type the name on the new bill page, and changeable there.

Each category has a color, shown as a small dot wherever the category
appears — a 7-color preset (one per default category) plus the browser's own
picker for anything else, changeable any time from Group Settings →
Categories.

<details>
<summary>How category colors are chosen and painted</summary>

The presets (`src/lib/categoryPalette.js`) were picked with a validator rather
than by eye: each clears 3:1 against the page in both themes, and any two
stay clearly apart for full color vision — *any* two, because ring slices sort
by amount, so any pair can end up side by side. What's saved on a category is
the preset's hex; what's painted goes through `categoryColor()`, which turns a
preset into `var(--category-N)`. `src/styles/tokens.css` defines those variables per
theme (dark mode gets its own lighter steps) and for the **color-blind
palette** (Settings → Layout, per device): the same color families re-stepped
in lightness so any two stay apart under the two common kinds of red-green
color blindness, at some cost to full-color separation, which is why it's
opt-in. Custom colors skip all of this and show exactly as picked.

No palette can make seven or more categories reliably distinguishable by
color alone for color-blind readers, so the category name belongs next to
its color, everywhere one is drawn: the rows under the stats ring, stats bars, budget rows,
filter chips, subscriptions, and a bill's items. Items show it one of two
ways (Settings → Layout, per device): on a small line under each item (the
default, receipt order kept), or grouped under one heading per category with
that category's subtotal (`src/lib/itemGroups.js`). The pre-September-2026 presets were
migrated to the new ones (`20260928171620_category_palette.sql`); the old
yellow/pink/navy extras were dropped as presets and stay as custom colors
where used.
</details>

## Budgets

A personal (not group) budget per category, set at **Settings →
Budgets** — profile-level since you're very possibly in more than one
group. A **Week/Month** switch there picks which period you enter and see
budgets in; underneath it's always stored as a monthly figure
(`src/lib/budgetPeriod.js` converts), so switching never rewrites what's
saved. Categories with the same name (trimmed, case-insensitive) across
every group you're in share one budget.

Renamed from "Spending thresholds" in the UI — kept as "threshold"
internally (state names, the `spending_thresholds` table, `lib/thresholds.js`)
to avoid a database migration and a much wider rename for no visible
benefit; only user-facing copy changed.

They have a **Budgets** tab on **Your stats** (`/stats`) once set. It has its
own ‹ › week or month (whichever the switch above picks, up to a year back),
whatever period the page shows, and always counts your own proportional share
of what's been spent, never what you've fronted for anyone else. Each budget
says how many of the last six weeks or months it went over, measured against
the budget as it is today, since only the current amount is stored.

Each group's stats page has **Your budgets** in its Budgets tab too, for the
budgets whose category that group has: the same figure for this week or month
(still across every group, so it never disagrees with Your stats), plus
how much of it was spent in that group. `useGroupBudgets()` loads it on its
own, only if you have any budgets; the page calls it to know whether there's
a tab to offer. `src/lib/budgets.js` holds the maths both pages share;
`src/components/BudgetBars.jsx` draws the bars on both.

Shared **group budgets** are separate from personal budgets (`group_budgets`
table + `groups.group_budgets_enabled`, off by default). In **Group settings →
Group budgets** (`?section=budgets`), the group admin can turn shared group budgets
on and set monthly/weekly category limits (enforced in Postgres RLS via
`is_group_admin()` and `set_group_budgets_enabled()`). When enabled, every
active member sees **Group budgets** and their progress against the **group's
total spending** (all members combined) in the same tab of **Group stats**
(`src/components/SharedGroupBudgetsSection.jsx`, `src/lib/groupBudgets.js`).

## Period-over-period comparison

Group stats and Your stats both compare whatever period you're viewing
(week/month/year) against the one before. The ring says it in words ("17% more
than November", `describeComparison()`); each category, and what you fronted,
has a short badge ("▲ 17%", `ComparisonBadge.jsx`) that a screen reader hears in
full. Something with nothing spent on it before is "new" instead of a
nonsensical percentage. More is red and less is green, the other way round from
a balance. Your stats includes departed groups in both figures, via their frozen
departure snapshots.

## Time period controls

Both stats pages are laid out alike: the period, what was spent and on what
(`SpendingStage.jsx`) with two figures under it, then tabs (`StatsTabs.jsx`) of
rows (`StatsList.jsx`), and "How these numbers are counted" folded at the end.
A tab is there only when it has something: **Months** for a year or all time,
**People** in a shared group, **Budgets** once there are any.

- **The period** (`PeriodPicker.jsx`) is a name between two arrows. Tapping the
  name opens a sheet with every week, month and year there is; nothing before
  the first bill or after today can be picked. The arrows also answer to ← / →,
  see [Keyboard navigation](#keyboard-navigation).
- **The figure at the top** turns between a ring, columns and a running total:
  see [Spending graphs](#spending-graphs).
- **With several currencies** the figure is in one, picked above it. The others
  are said in words under it, never added up.

<details>
<summary>Saved defaults, and where the numbers come from</summary>

- **A shared default period** — every stats page opens on your saved default
  (out of the box, Month), set from Settings → Layout; it's one preference,
  not one per page — changing it there changes it everywhere.
- **Hiding your budgets** — a switch in Settings → Layout, for both pages, on
  this device. It's saved as `thresholdsPosition`: `'hidden'`, or anything else
  for shown (`'top'` and `'bottom'` were places on the page before the tabs).
- **Stats come from the server, per day** — Group Stats and Your Stats make
  one call each (`get_group_stats()` / `get_account_stats()`, see [How the
  data model works](#how-the-data-model-works)) that returns integer-cent
  totals per calendar day in your device's time zone, so every period on the
  picker, and the Budgets tab's own week/month history, is just a sum
  of days on the phone, with no second request and no "still loading your
  history" step. A group's "Your budgets" section reads the same per-day data
  (shared in memory, so it isn't fetched twice).

All of the above persist in `localStorage`, same mechanism as currency and
dark mode — they won't follow you to a different device.
</details>

## Spending graphs

The figure at the top of both stats pages is a stage with three pictures of the
same spending (`SpendingStage.jsx`). They sit on a wheel, so swiping either way
goes round and round; the dots under it do the same, and say which one is up.

- **The ring** (`SpendingRing.jsx`): by category, clockwise from the top in the
  list's own order, largest first. A group you left before category history was
  kept shows as an empty part.
- **The columns** (`SpendingColumns.jsx`): a day each for a week or month, a
  month each for a year or all time, with the categories stacked in the same
  order. A dashed line marks the average month, counting whole months only, from
  the first with a bill in it.
- **The running total** (`SpendingLine.jsx`): the period up to today, with the
  period before beside it in grey. The figure is compared with the same day of
  that period, which is fairer than a whole month against part of one.

**Touching focuses.** On the ring, or in the list, a touch adds a category: the
middle shows the sum of those picked, the columns and the line only those. They
stay picked in the other pictures and in other periods. On the columns or the
line a touch reads a day (or month), and the list follows with that day's
amounts. "Show every category" or "Show all of December", above the list, goes
back a step, and so does touching the same thing again.

<details>
<summary>How it works</summary>

- **One hook for both pages** (`src/lib/useSpendingStage.js`) holds the view,
  the picked categories and the point being read, and writes every caption. The
  pages only hand it their days and categories.
- **The numbers** (`src/lib/spendingViews.js`) come from the per-day totals the
  page already has, added up in cents. The line and the columns end today, or
  later if a bill is dated ahead: the total counts it, so they do too.
- **The movement** (`src/lib/useStageTurn.js`) is one number, set by the finger
  and then carried on by a spring at the finger's own speed. Each frame is
  written straight onto the few elements that move and React only renders once
  a turn is decided; that's what keeps it smooth on a slow phone. A swipe counts
  when it's quick, however short, or has come 55px; a mostly vertical one
  scrolls the page. With reduced motion it jumps to the next picture.
- **Keyboard and screen readers:** the pictures are hidden from screen readers.
  The figure, the dots (buttons) and the category rows say the same in words. The
  stage takes focus: ← / → move through the days there, `Esc` goes back a step.
- Everything is hand-rolled SVG and CSS, not a charting library, consistent
  with the rest of the app.

The graphs had pages of their own before; `/stats/graphs` still leads to the
stats.
</details>

## Your month

`/stats/month?m=2026-11` (`MonthStory.jsx`, lazy-loaded) tells a month in up to
five full-screen pages: the month, your share with the months before it, the
categories, one price that changed, and a receipt to sum up. Tap on, tap the
left third to go back, or use the arrow keys and `Esc`. It opens from Your stats
(the month on screen, or the last whole one) and from a card on the groups page
in the first ten days of a month, until it has been opened on that device.

- The figures come from the same payload as Your stats
  (`src/lib/monthStory.js`), so the two agree. They're always your own share.
- A month still going on says "so far" and isn't compared with a whole one.
- With several currencies it's told in the one used on most days. The others
  get a line at the end, never a sum.
- The price page (`src/lib/priceChange.js`) appears only when it's certain:
  the same item (one you had a share in), at exactly the same price on at least two earlier bills, and
  now 2–60% dearer or cheaper. That leaves out anything sold by weight.

## Keyboard navigation

Opt-in — nothing changes until you actually press one of these, and typing
into any field (search, an amount, a filter) is never intercepted.

| Where | Keys | Does |
|---|---|---|
| A group's bill list, the groups list | `↑` / `↓` | Move a highlighted selection |
| Same lists | `Enter` | Open the highlighted row |
| Same lists | `←` / `→` | Flip pages |
| A group's bill list | `/` | Jump straight to search |
| Stats pages | `←` / `→` | Previous / next period |
| Stats pages, with the columns or the line focused | `←` / `→`, `Esc` | Previous / next day or month, back a step |
| Your month | `←` / `→`, `Esc` | Previous / next page, close |
| Anywhere with a popover open | `Esc` | Close it (menus, search, filters) |

The bill list's Pagination bar also docks near the bottom of the viewport
once scrolling would otherwise carry it past that point (`position:
sticky`, not `fixed` — a permanently-floating pill was tried and reverted
for staying visible well past where it should settle into the page's own
flow on a short page). Switching pages via the pill itself re-scrolls to
the new page's own bottom rather than leaving it at a stale scroll position
— applies everywhere `Pagination` is used, not just the bill list.

## Subscriptions

"Subscription" is user-facing terminology only — everything underneath
(the `recurring_bills` table, `lib/recurringBills.js` and everything it
exports, `recurring_bill_id` on `bills`) keeps its original name throughout
the codebase. Same reasoning as "Spending thresholds" becoming "Budgets"
everywhere it's actually shown: renaming the schema/module too would cost
a real migration and a much wider rename for zero visible benefit.

A template for something that repeats (rent, a subscription) — a fixed
amount, one payer, a fixed split — managed from Group Settings →
**Subscriptions** (`GroupSubscriptionsSection.jsx`; the standalone
`/groups/:groupId/recurring` page this used to be its own route for is
gone, folded into the section; adding and changing one happens in a drawer). A generated occurrence is just an ordinary
bill afterward, editable (including switching it to multiple payers) like
any other.

Each subscription row has a "⋮" menu — **Edit**, **Pause**/**Resume**,
**Delete**:

- **Edit** re-populates the same form used to create one (scrolled to and
  outlined so it's clear which one it's now pointed at) and re-submits
  through `updateRecurringBill()` instead of `addRecurringBill()`. It's
  deliberately narrower than creation — only what a generated bill
  *contains* (title, amount, category, who paid, who splits it), never
  **frequency** or **start date**, since those anchor `next_due_date`/
  `day_of_month`, already stored and potentially already advanced past the
  original start date; editing them after the fact risks silently
  corrupting future occurrences. Delete and recreate covers "I want this on
  a different schedule" instead.
- The "Add"/"Save changes" button stays disabled until title and amount are
  genuinely valid (and, in a real group, at least one person is still
  selected to split with).

Due bills are made by the database, not the app:
`generate_due_recurring_bills()` (`supabase/schema.sql`) runs every hour at
five past, on its own, through Supabase's built-in scheduler (pg_cron), so a
bill appears on its due day even if nobody opens the app. It creates every
missed occurrence in order if one was somehow skipped, not just the most
recent, with the same "the 31st lands on Feb 28, then back on Mar 31" rule
(`recurring_next_due()`). It runs in one transaction and locks each
subscription while it works, so two runs at once can never create the same
bill twice. "Today" is evaluated in the subscription creator's stored
`profiles.time_zone` (auto-detected on sign-in and editable in Settings →
Profile, falling back to `Europe/Rome` if unset), and each bill is dated
midnight in that zone; changing time zones never creates duplicate occurrences.
Opening a group also calls `process_due_recurring_bills()`
for that group (members only), so a bill due since the last hourly run
shows up straight away. Deleting a template asks whether to keep or delete
the bills it's already generated.

## What a bill row shows

Each bill in the list shows its total, plus what that *specific bill* means
for you personally: **"You borrowed [x]"**, **"You lent [x]"**, or **"You
are not involved"** — independent of the group's overall running balance
shown at the top of the page, since fronting one bill doesn't mean you're
"owed" overall if you're behind on others.

It starts with its category: the colour in a small tile, the name under the
title, before any note.

A bill you're not part of (you neither paid nor share any of it) steps back:
a grey dash stands in for its total by default, or the total itself in the
same grey (Settings → Layout → "Bills you're not in", per device,
`uninvolvedBillDisplay` in `src/lib/groupViewPreferences.js`). It's
independent of the lent/borrowed line: with that off, the dash still shows.
Until the bill's totals and your own membership are known, the row shows the
normal amount, so none of your bills flashes up as someone else's.

## Searching and filtering bills

A group's bill list has a **Search** bar and a **Filters** panel, both
collapsed by default (opening search: the **Search** button, or `/` from
anywhere on the page). `src/lib/billFilters.js` combines all of it
client-side against already-loaded data, so typing never fires its own
round-trip:

- **Search** — a bill's title or note, ignoring case, accents and word order
  (`tuesday lidl` finds "Lidl - Tuesday"); part of a word is enough. Only
  when nothing in the group matches as typed does it list similar names
  instead, allowing a typo per word (two from 8 letters up, none under 4),
  and the page says so.
- **Tags** — a bill's effective tag set is every item's own category (or the
  bill's, or "uncategorized"); a **Match any / Match all** switch decides
  whether one selected tag is enough or every selected tag must appear
  somewhere in the bill.
- **Amount** — a two-handle range slider bounded by the group's actual
  cheapest/most expensive bill (`src/components/RangeSlider.jsx`), or type an
  exact value into either number below it.

Opening a bill and coming back normally resets all of this — plain
component state on the group page (`src/lib/useBillFilters.js`), which
unmounts on that round trip since bills live on their own route.
**Keep my search and filters** (Settings → Groups, off by default) opts into
keeping it instead:
`src/lib/groupFilterState.js` is a small in-memory-only cache (deliberately
no `sessionStorage` mirror, unlike most of this app's other caches — a real
page refresh should still clear it) that `useBillFilters.js` seeds its filter
state from on mount and writes back to on every change, only while the
preference is on.

## Bill actions: deleting and sharing

Every bill has a **⋮** menu (`src/components/BillActionsMenu.jsx`) with
**Select**, **Share**, and **Delete**. With one or more bills selected, a bar
above the list adds **Share** (one combined recap) and **Delete selected**.

Press and hold a bill row for a faster way into select mode with that row
already checked — `src/lib/useLongPress.js` is a small, reusable Pointer
Events-based hook (covers touch/mouse/pen with one set of listeners; not
this app's usual separate touchstart+mousedown pair, safe here specifically
because nothing else on the row listens for those legacy events too). It
swallows the click that still follows the eventual pointerup by calling
`event.preventDefault()` from its own `onClick` — since `Link`'s own click
handler only navigates `if (!event.defaultPrevented)`, that's enough to
stop a long press from *also* navigating into the bill, no extra
navigation-blocking logic needed on the bill list's side
(`GroupBillList.jsx`).

For wiping a group's *entire* bill history in one shot, Group settings'
**Leave or delete → Delete all bills** is the one bill-deleting action that's
admin-only — every other delete path stays open to any active member. It
asks whether to also delete the group's settle-up (payment) records, and
takes a press and hold (see "Settings page" above), since it can erase everything a group has
ever recorded. Every delete path except this one (and even then, only if
asked) leaves payment records untouched — they're a separate ledger of
cash that's already changed hands, not data owned by any particular bill.

## Payments between people

**Record a payment** (`RecordPayment.jsx`) asks who paid, who got it and how
much. The page keeps the payment and saves it, and one of three looks draws it,
all from the same `form` object (`PaymentParts.jsx` has what they share):

- **Face to face**, the default (`PaymentFaces.jsx`): the two people with the
  money between them. The arrow swaps them.
- **Slip** (`PaymentSlip.jsx`): a receipt that fills in with the sum.
- **Circle** (`PaymentCircle.jsx`): everyone in a ring; tap who paid and then who
  got it, or drag from one to the other. The faint lines are the debts there are.
  With more than 12 people it's face to face: a ring has no room for the names
  (`src/lib/paymentRing.js` has its geometry).

- **The suggestion:** if you owe one person, the page opens with that; if you're
  owed, with you getting it. It stops at the first thing you choose or type, and
  never changes afterwards.
- **What it says under the amount** is what whoever pays will still owe *in
  total*. Debts are matched again after every payment, so "still owes you" could
  be wrong a second later (`paymentNote()` in `src/lib/payments.js`).
- **People who've left** are offered only after "Show people who've left".
- Once it's saved the coin crosses over (or the slip is stamped) for a second,
  then comes the ink.

**History** (`History.jsx`) lists every payment. It has two looks, again from one
object (`history`), with the sums in `src/lib/paymentHistory.js`:

- **By month**, the default (`HistoryMonths.jsx`): what you received and paid, a
  card per month, and a face to tap for only your group's payments with that
  person.
- **Till roll** (`HistoryRoll.jsx`): one long receipt.

A tap on a payment opens who recorded it and when, with **Undo**. An undone
payment stops counting at once; the row leaving is only a picture. The page
starts with whole months, at least 20 payments, and "Show earlier payments" adds
20 more; the totals always count everything. A payment that was a bill before says
so, and has **Turn back into a bill** in place of Undo
([Payments among your bills](#payments-among-your-bills)).

Both choices are per device (`src/lib/paymentLooks.js`), in
[Settings → Secret](#settings-page).

## Your groups & inviting people

The groups list (`/`) opens with where you stand across all your groups
(`HomeBalance.jsx`): the overall figure, and what's owed each way when it goes
both ways. It's the same total as on Your stats, so a group you've left with a
balance still open counts, and a note says so. Each currency gets its own line.
Each group's card (`GroupCard.jsx`) says where you stand there and who's in it.
`src/lib/homeBalances.js` fetches all of it in the background and keeps the last
copy on the device; without it the cards show just their names.

Your groups come paginated at 10 per page. The green + makes a new one
(`NewGroupSheet.jsx`). **Share an invite link** and **QR code** (for someone
standing next to you) are in Group settings → **People** — both generated
client-side, no third-party image service involved.

Opening an invite (or a guest's claim link) while signed out goes to the
sign-in page, which says why, and back to the invite once you're in —
the link is remembered for a day in that browser (`src/lib/pendingRedirect.js`),
so it survives a brand-new account's email confirmation opening in a new
tab. The emailed link itself (a new account's confirmation, or a magic
link) also points back at the invite, so it still lands there when it
opens in a *different* browser, such as a mail app's built-in one, where
nothing was remembered. That needs the deployed site's `/**` on Supabase's
Redirect URLs allowlist (Setup step 5); without it Supabase sends the link
to the bare site instead, which still works in the same browser.

- **The sign-in page** (`Login.jsx`, drawn by `FrontDoor.jsx`): a receipt with
  people around it and one empty place. Creating an account, signing in, the
  magic link and a forgotten password each open in a drawer, and the empty
  place takes the initial of the name you type.
- **An invite link** (`JoinGroup.jsx`) joins straight away and shows it: the
  people around a table (`GroupTable.jsx`), you taking the empty place, then the
  group. A tap skips it. Somebody already in the group just gets the group.
  Joining asks nothing, so the group opens with a welcome
  (`WelcomeDrawer.jsx`) that has the way out: **Not my group, take me out**
  leaves it again. Somebody coming back to a group they had left gets a shorter
  one, without that button, since there may be money open.
- **A claim link** (`ClaimGuest.jsx`) asks first, since it takes over a guest's
  whole history: "Are you Franco?", among the others of the group. Who they are
  comes from `get_claim_people()`; without an answer it asks without them.

## Motion

Movement is part of Spesa's look; the rules are in the design system's brand
book (**Motion**). There's no animation library.

- **Ink** (`InkProvider.jsx`, above the routes; `useInk()` in
  `src/context/InkContext.js`) covers the screen when a bill is saved, when the
  last debt of a group is paid, and between the pages of [Your month](#your-month).
  `spill()` runs `onCovered` once nothing underneath can be seen: that's when to
  change page. What it announces is saved before it starts, and a tap skips it.
- **Rolling amounts** (`RollingAmount.jsx`) turn digit by digit to a new value.
  A named one remembers what it last showed, so a balance that changed while its
  page was closed rolls on from there (`src/lib/rollingAmounts.js`, wiped at
  sign-out). Screen readers get the plain amount.
- **One page turning into another** (`src/lib/pageGrowth.js`, `PageLink.jsx`,
  `BackButton.jsx`'s `page`): a group, the pages inside it, Your stats and the
  account settings open and close in one of three ways, kept per device
  (`src/lib/pageOpening.js`):
  - `along`, the default: what you tapped comes along. The parts both pages
    have (a name, an amount, a face, a button's own words) fly to their place,
    and the rest comes in around them. An element says what it is in
    `data-fly="<page>.<part>"`; the same part on both pages is one thing that
    moves. What holds something flying may only fade in: moving it would move
    the target.
  - `sheet`: the page comes up from the bottom, over the one you were on.
  - `side`: it comes in from the right.

  It uses the browser's View Transitions, for taps, clicks and the browser's
  own back and forward. A browser without them, or a link opened from the
  keyboard, just changes page. `PageLink` loads the page's code first (`src/lib/pageChunks.js`,
  a quarter of a second at most), and the page says when it has something to
  show (`usePageArrived()`). Nothing that flies may leave the page half way:
  wait for `travelEnded()` before swapping a placeholder for the real thing.
- **The phone's back gesture** (`src/lib/browserMoves.js`) moves like the back
  arrow, bills included. It holds the browser's `popstate` until the movement has
  its picture of the old page, then passes it on to the router, so it has to
  listen before the router does (`main.jsx`). Where the phone already slides the
  page itself (`hasUAVisualTransition`: iPhones, and Chrome on newer Androids), it
  stays out of the way. A site can't turn the phone's own off.
- **The back arrow** (`BackButton.jsx`) takes a real step back when the page it
  names is behind this one, however many pages back, so the phone's own back
  never reopens what was just left. `src/lib/pageTrail.js` remembers which page is
  where in the history, as the browser doesn't tell. A page opened directly (from
  a notification, say) gives its place to the one the arrow leads to. A payment,
  or a bill saved offline, steps back to its group the same way and takes its
  notice along (`useReturnWithNotice()`), so the group isn't there twice.
- **A bill opening from its row** (same file), whatever the
  choice above, also from 1024px, where it opens beside the list and the list
  stays still: its name and total fly to their place while a line becomes the
  top edge of the receipt, which unrolls from it. Going back does the reverse. The bill page starts
  from what the list already knew (`expected` in `useBillData.js`), so it opens
  at its real size on a first visit; that's only to look at until the bill
  itself has loaded (`confirmed`), and the list comes back on the page and at
  the scroll you left (`place` in `GroupSplit.jsx`).
- **The + growing into a new bill** (`openNewBill()`, same file): a green circle opens from the button
  until it covers the page, then clears to show the form. **Cancel** closes it
  back into the button.
- **The stats ring** draws itself from the top as the page opens, while its amount
  counts up and the rest rises under it, about 1.2s in all (`.is-opening` in
  `pages/stats.css`, `useOpening()`). Another period moves the arcs in place.
- **Settle up**: a seesaw levels out as debts are paid (`SettleSeesaw.jsx`), and
  a paid row leaves with its amount sliding across and a stamp
  (`PaidDebtRow.jsx`). The leaving row is only a picture. Which debts can still
  be paid is decided by `paid` in `SettleUp.jsx`, never by what's moving.
- **The settings pages** ([looks](#settings-page)): from the group's page the gear
  flies into its place and the cards rise in after it. A section comes in from the
  side it's on, the strip's pill glides under the name that's on, and tiles open
  their drawer from the bottom.
- **Record a payment and History** ([looks](#payments-between-people)) have an
  entrance of their own, all in `pages/payments.css`: the faces come in from both
  sides, a slip prints out of its slot, the ring's people pop up one by one. The
  few parts that move from a measured place (a swap, a coin along its line) go
  through `playMotion()` (`src/lib/playMotion.js`).

- **Signing in** (`src/lib/takeSeat.js`): the circle with your initial flies to the
  header and turns into the button with your name. The real button is hidden until
  it lands, in the same spot. The sign-in page is only a picture by then, gone in
  0.2s, and the home page comes in after it.
- **Joining and claiming**: you arrive in the empty place, or the guest's circle
  turns over into yours, and everybody else hops.

All of it stops with the device's "reduce motion" setting
(`prefersReducedMotion()`): final states at once, no ink. Windows calls it
"Animation effects", under Accessibility → Visual effects.

## Personal spending

The **Personal** tab on the groups list (`/`) opens a single-member group
that's just yours — auto-created the first time you open the tab, no setup
step. It's a real group under the hood (`groups.is_personal`), so
categories, budgets, receipt scanning, subscriptions, stats, and CSV
export all just work; only Invite, "paid by"/"split with" pickers, and
Settle Up are hidden, since there's never anyone but you in it. It folds
into "Your Stats" automatically, same as any other group.

### Importing a bank statement

`/groups/:groupId/import-bank-statement` (linked from the Personal space's
own Group settings → **Import and tidy up** — not available for a real group yet) turns a
bank or credit-card statement into bills.

#### Getting the data in

- **CSV or Excel export**, if your bank offers one — parsed locally, no AI
  required. `src/lib/bankStatementRows.js` does the actual
  column-detection-plus-parsing for both formats: common column aliases
  (Date/Payee/Amount, or separate Debit/Credit), currency symbols, either
  thousands-separator convention ("1,234.56" or "1.234,56"), and
  parenthesized negatives. A second text column next to the description —
  an Italian bank's "Dettagli" beside "Operazione", a "Memo" or "Notes"
  column elsewhere (`DETAILS_ALIASES`) — is read as each transaction's
  `details`: the bank's longer text, which is often where the real
  merchant is when the description is only "Pagamento Pos" or a direct
  debit's boilerplate. `bankStatementCsv.js`/`bankStatementXlsx.js` are
  thin per-format wrappers around it — Excel via a lazily-loaded
  `read-excel-file`, so it doesn't cost every other page's bundle size.
  Excel exists specifically for mobile: redacting a PDF or exporting to CSV
  is realistically a desktop-only step, and a bank that only offers
  PDF/Excel downloads would otherwise leave a mobile user stuck.

  If Claude, Gemini, or Ollama is set up in Settings → Receipt scan, the heuristic
  column match also gets a second opinion from that AI (`src/lib/
  bankStatementColumns/`, sent the header row plus a few sample rows, not
  the whole file) — useful for a header the alias list doesn't recognize
  (a different language, an unusual bank's own wording). The heuristic's
  result is trusted by default; the AI's only replaces it when the two
  genuinely disagree, and always with a review-screen notice to
  double-check dates and amounts — this app's usual "flag, never apply
  silently" rule for an AI suggestion (see `bankStatementTabular.js`, the
  orchestrator both formats go through). Since the heuristic already works
  standalone here (unlike the PDF path below), this one check has its own
  opt-out (`bankStatementAiColumnCheck` in `receiptSettings.js`, on by
  default), independent of whichever AI service is configured for
  everything else.

- **PDF statement** — read by whichever AI service is set up in Scan
  settings (Claude or Gemini only; Ollama's local models don't reliably
  take a multi-page PDF the way those two hosted APIs do, so there's no
  local fallback here the way receipt scanning has one). Strip anything
  sensitive beyond the transactions themselves — account number, name,
  address — before uploading, since the file is sent to that provider.

- **Bring your own AI chat**, for anyone without a Claude/Gemini API key
  set up here — a Claude Pro subscriber with no API tokens, say. A
  collapsible section on the landing screen holds a ready-made prompt
  (`byoAiPrompt` in `ImportBankStatement.jsx`, built from the group's own
  real category names) with a one-click copy button — paste it into
  whichever AI chat app you already use, attach your own redacted
  statement, paste back the CSV it hands you. That CSV asks for the same
  `Date,Description,Amount,Category` shape the rest of this pipeline
  already understands, so it goes through the identical parse →
  column-detection → review flow as an upload, not a separate code path.
  The `Category` column (recognized via `CATEGORY_ALIASES`) is also how a
  guess round-trips straight into `categoryId`, resolved by name against
  the group's real categories (`initialReviewEntry`) — a name that doesn't
  match is handled like a bank's own category, below. Same
  redaction warning as the PDF path applies, since a third-party chat app
  is seeing the statement either way.

#### Where a category suggestion comes from

A statement can say several things about what a transaction was, and none
of them is certain, so each is weighed rather than obeyed. Every spending
row's category starts from the best of these, in this order, and the
review entry records which one it was (`categorySource`, see
`initialReviewEntry` in `bankStatementReview.js`):

1. **This merchant's earlier bills** (`history`). When the group already
   has two or more bills from the same merchant and every one sits under
   the same category, that category is used and nothing else is asked
   (`buildCategoryMemory` in `bankStatementEvidence.js`, matching on the
   same normalized description duplicate detection uses). A description
   that has been filed under several categories — a payment processor's
   direct debit, a transfer app — is remembered as nothing.
2. **The AI** (`ai`), when one is set up in Settings → Receipt scan. It is asked
   about more than the title (`classifierEntry` → `classifyEntries` →
   `buildClassifyPrompt`): the details text with every number taken out
   (`detailsForClassifier` drops any token with a digit in it, IBANs and
   masked-card runs, so card, account, mandate and reference numbers never
   leave the device — a name written in the details does), and the bank's
   own category for the row, with what that bank category was matched to
   before if it was. The prompt tells it how far to trust each: follow the
   merchant when the merchant is clear, lean on the bank's category for a
   merchant it doesn't recognize, and answer nothing at all for a line
   that only names a payment service or a person. Its answer replaces a
   category that only came from the bank, including when the answer is
   "can't tell" (`applySuggestions`).
3. **The bank's own category** (`bank`, the file's category column —
   `categoryHint`). A bank's label is often generic and sometimes wrong (a
   purchase paid through PayPal under "direct debits and utilities", a
   café under electronics), so it only pre-fills a row until something
   better arrives, and stays only when no AI is set up or the AI couldn't
   be reached.

A category the person picks on the card (`manual`) is never replaced.

The bank's category names essentially never match this app's own
(different wording, often a different language). With an AI set up that
doesn't matter — the AI reads the bank's wording as it stands. Without
one, a one-time **"Match bank categories"** step runs right after parsing,
whenever a spending row has a category name that doesn't already match a
group category and hasn't been matched before (categories that only
appear on money coming in are never asked about, since those rows never
get a card). `src/lib/bankCategoryMappings.js` remembers each choice per
group, localStorage-only (a device's own view of how a bank's wording maps
to a group's categories — not worth a database table or cross-device
sync), so a given bank's categories only ever need matching once per
group, not once per statement.

#### Reviewing, pausing, and resuming

Every path lands on the same review flow: one transaction at a time, not a
single long list — a 200-row statement felt overwhelming as a flat list,
and one-at-a-time is also what makes pausing safe (below). Each card shows
the date, amount, an editable description (for when the bank's own wording
isn't what you'd want as a bill title), the statement's details text and
the bank's category when the file has them, a checkbox to include or skip
it, and a category with a line under it saying where it came from (above)
so a guess reads as a guess. Credits
(salary, refunds, incoming transfers) never get a card — they can't be
imported either way. A progress line ("47 of 180, 46 reviewed") and a
**← Back** button sit alongside Next/Finish, since going back to fix an
earlier card is expected, not an edge case.

Each transaction becomes a real bill the moment you move past its card —
not all at once at the end. That's what makes pausing genuinely safe:
closing the tab mid-statement loses nothing already confirmed, and Group
Settings' own import link turns into "Resume bank statement import — N of M
remaining" whenever one's unfinished (`bank_import_drafts` in schema.sql
holds the still-unreviewed transactions; a reviewed one isn't kept there
twice, since it's already a real bill by then). Only one import can be in
progress per group — starting another means resuming or discarding the
first from the wizard's own landing screen. Going back and changing an
already-committed transaction updates that same bill rather than creating a
second one alongside it (`src/lib/bankImportDrafts.js`,
`ImportBankStatement.jsx`'s own `confirmCurrentCard`).

<details>
<summary>Duplicate detection</summary>

Runs automatically, client-side, no AI needed — see
`src/lib/bankStatementDetection.js`.

(This used to also detect likely-recurring charges and offer a one-click
Subscription template, clustering transactions by merchant name and exact
amount. Removed — in practice it clustered unrelated purchases that shared
a payment processor's own generic descriptor rather than the actual
merchant, e.g. every PayPal-routed direct debit reading as "PayPal Europe
S.a.r.l. et Cie S.C.A" regardless of what was bought. That's not a
tunable false-positive rate — the statement's own description field
genuinely doesn't carry the distinguishing information in that case.
Setting up a Subscription by hand, from Group Settings, is unaffected.)

- **Duplicates**: a transaction matching an existing bill's merchant and
  amount within a few days defaults its checkbox off, flagged "possible
  duplicate" — for re-importing an overlapping statement period. Still
  editable, in case it's a false positive.
- **Already recorded elsewhere**: a transaction matching a bill's *amount*
  in one of the account's *other* groups, within the same few-day window,
  is flagged "already in \<Group\>?" — a shared expense (split with a
  friend, already a bill there) showing up on your own statement too.
  Deliberately amount + date only, no title match required — a shared
  bill's title has no reason to resemble the bank's own wording for the
  same charge.

</details>

## The in-app guide

`/guide` (also in Settings → Help and updates, both rendering the
same `src/components/GuideSection.jsx`) is a searchable, topic-by-topic
guide covering the whole app — worth keeping in sync as features land.
Topics are grouped (Getting started, Bills & splitting, Settling up,
Sharing & importing your data, Stats, Group management, Your account);
browsing one group at a time uses the settings' strip of names
(`SectionStrip.jsx`) on the standalone `/guide` page, and a horizontally
scrollable row of chips when embedded in Settings (`compact` prop). Typing a search query bypasses both and flattens every group's
matching topics into one force-opened list, same as before either
existed. Each topic is still its own self-contained `<details>` entry —
keep new/changed ones short enough to stay skimmable; split a topic that's
grown long into two rather than letting it become another wall of text.

## Recaps, PDFs, and CSV

Every bill, every group's settle-up (that one's the share icon on the
group page, next to Stats and Settings), and every stats page has a single
**Share** button (`src/components/ShareButton.jsx`) with up to three
options, each only offered where it actually applies:

- **Share as text** — via the phone's native share sheet (falling back to
  clipboard on desktop), formatted with WhatsApp's own `*bold*`/`_italic_`
  syntax rather than markdown, since markdown wouldn't render there.
- **Download as PDF** — the browser's own print dialog, not a new dependency.
  Renders through a React portal into a dedicated `#print-root` sibling of
  `#root`, swapped visible via `@media print` — the fix for a real bug a
  `visibility: hidden` approach had (invisible content still reserved its
  full height, routinely producing a trailing blank page).
- **Export as CSV** (`src/lib/csv.js`) — a bill's own CSV is one row per
  item; a group's is its whole bill history. Both have a Category column
  (the item's own category, else its bill's, else "Uncategorized"). Used to be a second, separate
  button next to Share — folded into the same menu instead, since "share as
  a recap" and "export as a file" were really the same underlying action in
  a different format, not two different features.

A bill's text and PDF recaps carry its categories the same way the bill
page groups them (`summarizeCategories()` in `src/lib/itemGroups.js`):
nothing when no item has a category, a "Category: …" line under the title
when they all share one, and a **By category** list of subtotals ("No
category" last) above the total when there are several. Sharing several
selected bills adds the same subtotals across all of them above the grand
total.

`ShareButton` itself supports an icon-only mode (`icon`), used for the
group page's own trigger and both stats pages' own headers (next to their
"see graphs" icon) — the same component either way, just a glyph instead of
a text label, with its own props for which of the three options above
actually apply (`getText`/`title` gate the first two together;
`onExportCsv` gates the third independently, so any group can offer all
three at once).

A personal space's share icon offers the exact same three options as a real
group's — the underlying recap is just a different shape, since there's
nobody to owe or be owed. `formatPersonalSpaceRecap()`/
`PrintablePersonalSpaceRecap` share total spent, bill count, and a by-category
breakdown, built entirely from `bills`/`categories` already sitting in
the group page's own state (`buildPersonalSpaceRecap()` in
`src/lib/groupBillActions.js`; `GROUP_BILLS_SELECT` already carries each
item's `total_price`/`category_id`) rather than a fresh fetch the way
sharing one bill or a few selected ones does — `ShareButton`'s `getText` is
called synchronously, and "Download as PDF" needs its printable content
already in the DOM the instant `window.print()` fires, so neither has
anywhere to `await` an on-demand round-trip. A full itemized transcript
(needing each item's name/quantity, not just its total) stays exactly what
selecting bills and sharing them from the list itself is for.

### Importing from Splitwise

`/groups/:groupId/import` (`ImportBills.jsx`, from Group settings → Import and tidy up)
brings in a Splitwise export. The whole file becomes one receipt
(`ImportSlip.jsx`): how much there is, who's who, what needs a look and whether
the balances match. Each line opens a drawer (`ImportDrawers.jsx`), one button
adds everything, and it can all be taken back.

- **Reading the file** (`src/lib/splitwiseImport.js`). A row has a **net balance**
  per person (positive = owed), not shares. With one person owed, who paid and
  everybody's share follow from it. A `Payment` row becomes a payment between
  people. Rows in another currency than the group's stay behind and are counted;
  rows without a date or an amount, or whose numbers don't add up, are listed.
- **Who's who** (`whoIsWho()` in `src/lib/splitwisePlan.js`). A name goes to who
  had it on the entries already here, then to the member it fits: the same name,
  the same first name, or a short form ("Ale" for "Alessandro"), as long as only
  one fits. Anybody else joins as a guest.
- **What's already here is left alone.** `import_entries` remembers every line
  brought in; older imports are recognised by their note, title, day and amount.
  Something added by hand with the same amount, a word of the title in common and
  at most seven days between them shows as "Maybe here twice", and is left out
  unless it's turned on.
- **Money, not spending.** Bills with a name like "Debt", paid by one person and
  owed whole by one other, can come in as payments, one name at a time. Splitwise's
  own settle-up entries always do. See
  [Payments among your bills](#payments-among-your-bills).
- **Categories come along** (`sortIntoCategories()` in `src/lib/splitwiseCategories.js`).
  Each category in the file goes to the group's own one it's most likely to be, and
  the "Categories" line shows them all to check, change or take away. "General" is what
  Splitwise files a bill under when nobody chose, so those come in without one, and can be
  sorted by name [afterwards](#sorting-bills-into-categories).
- **The balances** are compared to the cent with the file's own "Total balance"
  row, counting only what's in the file. A difference is shown with what may
  explain it, and never blocks: the button says "Add them anyway".

<details>
<summary>What the file can't say, and how it's added</summary>

Two kinds of bill can't be worked out from net balances, and have to be looked
at before anything is added:

- **More than one person is owed**: several paid, and the file doesn't say how
  much each. `likelyAnswer()` suggests one its numbers add up to.
- **Nobody is owed anything**: somebody paid for themselves, and the file doesn't
  say who. It changes no balance.

Either can be left out.

`add_import()` adds guests, bills, items, shares and payments in one
transaction, so a lost connection never leaves half of it. The page makes the
import's id: asking again with the same one adds nothing. It checks that
everybody belongs to the group and that each bill is paid and shared in full,
leaves out a category that isn't the group's (any more),
and it doesn't announce the bills one by one to the group. `undo_import()` takes
back what one import added, including what was changed on it since, and the
guests who came with it unless they're on something else by then. Whoever
brought it in or the group's admin can do that, from the last page or, later,
from the start page (the group's latest import only).

About 1,100 rows take under half a second in the database, against 3,000 or so
separate requests before.
</details>

### Payments among your bills

Money handed over that was written down as a bill counts as somebody's spending,
though nothing was bought. A bill paid by one person and owed whole by one other
is worth exactly as much to everybody's balance as a payment between the two, so
it can become one, and go back, without a cent moving.

`src/lib/handedMoney.js` finds them: `handedOver()` checks the shape,
`soundsLikeMoney()` the name. Splitwise's own names for settling up (English and
Italian) are sure; words for debts, loans and paying back in a few languages are a
maybe, and never turned without somebody saying so. The same two rules serve three
places:

- **`/groups/:groupId/payments-among-bills`** (`MoneyBills.jsx`, from Group settings →
  Import and tidy up; not for Personal): all of them by name, the sure ones already
  on. What's left off is remembered as a real bill (`bills.real_bill`) and not asked
  about again.
- **A bill's page** (`MoneyQuestion.jsx`): the question on a bill with such a name,
  and "Turn it into a payment" while editing any bill of that shape.
- **The [Splitwise import](#importing-from-splitwise)**, before anything is added.

`turn_into_payments()` checks the shape again in the database, keeps the date and
who made the bill, and puts the whole bill aside in `turned_bills`;
`turn_into_bills()` brings it back as it was, items, category, note and all. The
page names each payment before asking, so a request sent twice turns nothing
twice, and nobody is notified. Both take the group's import lock, as
`add_import()` and `undo_import()` do: taking an import back at the same moment
would otherwise miss a bill that's just been turned back. An import recognises a line whether it's a bill or
a payment now.

### Sorting bills into categories

`/groups/:groupId/categorize` (`CategorizeBills.jsx`, from Group settings → Import and tidy up, and from the
end of an import) takes the bills whose own category is empty, gathers them by name and goes through the
names. Nothing is saved until the last page, and then it can all be taken back.

**What has an answer already** is only there to check (`toReceipts()` in
`src/lib/billCategorization/receipts.js`). In this order: the category its items share, the one Splitwise had
for it (kept in the bill's note, read by `matchCategoryByName()` as the import does: the same name, then what
it may be called here, like "Dining out" → "Eating out", then the part of Splitwise's list it's in; "General"
counts as none), or the one the group's other bills with the same name have, if they all agree. Names
are compared without capitals, accents or extra spaces (`nameKey()`).

**The other names come one at a time**, each on a receipt (`SortReceipts.jsx`), the one with the most bills
first. They hang side by side: the strip on top, a swipe or a tap on a neighbour goes to another. A tap on a
category stamps the whole receipt and, if it had none, moves on to the next one without. Tapping the same one
again takes it off, and Undo takes back one step at a time. All the while the bills can be given to different
categories: the list button ticks some of them, and the category tapped then tears them off to a receipt of
their own (`moveBills()`; what ends up in the same category joins up again). A list of more than 10 unrolls
over the categories at once, by date, amount or who paid, in parts that can be ticked as a whole
(`BillTicks.jsx`, `inParts()`), and is rolled up again to choose where the ticked ones go.

**Check and save** (`SortCheck.jsx`) has everything as it would be saved: what you chose, what's still without
a category, and what had an answer, with the reason. A drawer moves a whole name or only some of its bills.
Tapping the category a name is in leaves it without one. With nothing to ask, this page comes first.

**Saving** (`src/lib/sortedBills.js`) sets each category on its bills, 100 at a time, and only where there is
still none: a bill somebody else sorted meanwhile stays as it is, and the page says so. If a part fails, what
went through leaves the list and the rest can be saved again; what was going to a category deleted meanwhile is
asked about again. "Take it back" clears only the bills that were saved, and only where the category is still the
saved one. Choices not saved yet are kept for the group until the app is closed or somebody signs out, so leaving
the page by mistake loses nothing.

**Ask AI**, on a receipt without a category, sends the names still without one (no amounts, dates or people)
and the group's categories to the provider set up in Settings → Receipt scan, all in one go. Its answers are only
marked as guesses: a person still taps each one. Names it couldn't tell, or that got no answer, can be asked again. So it prefers a plausible guess to none (see
`classifyPrompt.js`, which the bank statement import uses too), and can only choose from the group's own
categories. What the names mean in this household ("Iliad" is the internet) can be written in a field, kept for
every later run. Without a provider the same button leads to where to set one up.

## How the data model works

| Table | What it's for |
|---|---|
| `profiles` | Display name per user, auto-created on signup |
| `groups` | A household/trip/circle, with an invite code and `admin_id` |
| `group_members` | Every participant — a real account (`user_id` set) or a guest (`user_id` null, `display_name` set directly). `active=false` = left/removed, kept not deleted |
| `bills` | One receipt/expense. `paid_by`, `default_buyer_ids`, `category_id`; `real_bill` once somebody said it isn't just money handed over |
| `bill_payers` | Rows only once a bill's switched to multiple payers — the source of truth for who fronted it when present, `paid_by` cleared |
| `items` | One line item; `category_id` can override the bill's. A scanned one keeps the receipt's text in `printed_name`, and `name_suggested` while nobody has checked an AI's name for it. `set_aside` holds the items that became this one amount (see "Editing items") |
| `item_shares` | Who owes how much of each item (`member_id`, weighted `shares`) |
| `bill_pickings` | Everybody picking their own items on a bill: its link, until when it works, and when it was settled |
| `bill_pickers` | Who takes part, when they were done, and the key of the phone that picks as them |
| `picked_items` / `item_picks` | How each item stands (`open`, `everyone`, `decided`), and who picked how many of it. `item_shares` follows from these |
| `item_renames` | What a group calls a text printed on receipts, per shop (the bill's name), for the next scan |
| `payments` | A recorded cash transfer between two participants |
| `turned_bills` | The bill a payment used to be, whole, so that it can go back |
| `imports` / `import_entries` | Each file brought in, and which line of it became which bill or payment |
| `categories` | A group's own spending categories, seeded on creation |
| `recurring_bills` | A repeating-bill template; each occurrence is a normal `bills` row, linked via `recurring_bill_id` |
| `departure_snapshots` | A frozen personal record (day-by-day, with a category breakdown) for someone who left a group |
| `spending_thresholds` | A profile-level monthly budget per category *name* |
| `bank_import_drafts` | An in-progress bank-statement import's still-unreviewed transactions, one row per group, so it survives a closed tab (see "Importing a bank statement" above) |
| `push_subscriptions` | Per-device Web Push endpoints & encryption keys, strictly owner-only |
| `notification_preferences` | Per-account event toggles, lock-screen privacy (`private`/`detailed`), and quiet hours |
| `group_notification_settings` | Personal per-group notification mute (`(user_id, group_id)`), invisible to other members |
| `push_outbox` / `budget_alert_sent` | Internal server outbox & monthly budget-alert dedupe ledger (inaccessible via Data API; drained by `send-push`) |

The bill list groups under month/day date dividers, styled after Splitwise's
own activity feed (`groupItemsByDate()` in `src/lib/dateGroups.js`).
Settlement math lives entirely in `src/lib/settlement.js` — plain,
dependency-free JS worth a read; it never special-cases a real account vs. a
guest.

The two stats pages don't run that maths on the phone any more: Postgres does,
in `get_group_stats(group, time_zone)` (every member's fronted/share, the
group total and categories, and each day's top 5 bills) and
`get_account_stats(time_zone)` (only the caller's own figures per live group,
their balance in each, and their departure snapshots), both returning compact
per-day aggregates in integer cents that `src/lib/statsPayload.js` sums for the
selected period. Each day's amount is rounded once, half a cent away from zero
— the same rule `src/lib/money.js` applies on the JS side. Both versions of the
maths are pinned to each other by a shared fixture: `statsParity.test.js`
builds the expected payloads from the existing JS functions under three time
zones, and `supabase/db-checks/run-local.sh` checks the RPCs return exactly
those (`supabase/db-checks/fixtures/`; regenerate with
`UPDATE_STATS_GOLDEN=1 npx vitest run src/lib/statsParity.test.js`).

<details>
<summary>Guests, claiming, multiple payers, admin permissions, leaving a group</summary>

**Guests** — added from Group settings → **People** with no account at all
(`group_members.user_id` null, just a `display_name`). Every table that
references "a person" points at `group_members.id`, so a guest works exactly
like a real account for splitting, fronting, and settling up. Removing one
just flips `active` off — restorable any time. **Deleting one permanently**
is admin-only and blocked server-side unless they're off every bill,
payment, and subscription first, checked table-by-table in
`delete_guest_permanently()` and backed by non-cascading foreign keys
(`ON DELETE NO ACTION` on `item_shares.member_id` as well as `bills.paid_by`,
`bill_payers.member_id`, and `payments`), so deleting a member can never
silently drop their share off someone else's item.

**Claiming a guest profile** — "Send their claim link" on a guest generates a
one-time link sent directly to that person (not posted where the group can
see it); opening and confirming it (`claim_guest_profile()`) attaches their
real account to that exact `group_members` row, so every bill, item, and
payment they were ever part of is simply theirs — nothing to migrate. Before
that, the link shows the group's name and the guest's (`get_claim_preview()`),
and the names and avatars of the active members (`get_claim_people()`): only to
somebody signed in, with a link that hasn't been used.

**Multiple payers** — "Multiple payers…" opens a modal where several people
split fronting a bill, each with their own amount; nothing saves until the
amounts sum to exactly the bill's current total, and the modal counts down
what's left (or too much) as you type. `bill_payers` only gets
rows once this is used — the common single-payer case still just uses
`bills.paid_by` — and `settlement.js` funnels both through one
`creditPayers()` helper.

**Admin permissions** — one admin per group (`groups.admin_id`), starting
with whoever created it. Only the admin can remove someone *else*, from
Group settings → **People**; the role auto-passes to the longest-standing
remaining member if the admin leaves, or can be handed off directly from
that same page. Guest management (add/rename/archive) is open to any active
member — it's not "removing a real person against their will," so it isn't
gated the same way.

**Leaving a group** — Group settings → **Leave or delete → Leave this group** (any
member, admin included) flips `group_members.active` to `false`; nothing is
deleted, and old bills/items/payments stay exactly as they were. A
`departure_snapshots` row is recorded *at the moment of removal*, while
access still exists — the balance computed server-side by
`remove_group_member()` itself (from `get_group_balances()`), the
day-by-day paid/consumed totals and category breakdown sent by the app — so
"Your Stats" stays exactly accurate for a departed group forever without
needing to re-query it. Rejoining later just
resumes using live data, snapshot included.
</details>

## Roadmap

Roughly in likely order, nothing promised on a timeline — a personal
project, built as time and interest allow.

- Group-scoped Realtime updates for `items` / `item_shares` and chunked bulk
  import RPCs (the remaining at-scale follow-ups after Database Hardening
  Batches 1 & 2)
- Credits in the About section
- Receipt photo storage alongside scanned bills (later — kept off the free
  tier for now)
- Item price tracking across visits, beyond the one price in
  [Your month](#your-month) — a real fuzzy-matching problem (item names from a
  scan aren't perfectly consistent between visits), not a simple lookup
- Per-bill currencies and exchange-rate conversion (beyond today's per-group
  currency with separate totals per currency)
- More avatar icons added to the picker over time, beyond today's 16
- Let people upload their own SVG and turn it into an avatar icon, instead
  of picking only from the built-in set

## What's intentionally left simple (v1)

- No unequal-share UI on a single item — itemized bills already cover uneven
  splits by adding one item per person or group (`item_shares.shares` stays
  proportional under the hood for Splitwise imports)
- Offline drafts cover creating new bills and recording payments — editing
  existing server-side bills, deleting bills, and managing group settings
  stay online-only (offline data stays in IndexedDB per user and wipes on
  sign-out)
- Web Push notifications are opt-in in **Settings → Notifications** only (no
  auto-prompt on load), use a 2-minute debounce for new bills to skip empty or
  deleted drafts, and keep personal budget alerts un-scoped by currency (one
  alert per category per month across all currencies)
- No receipt photo is kept after scanning, only the extracted items
- A departure snapshot's day-by-day totals are trusted from the client
  (its balance is computed server-side) — reasonable for a personal-use
  app, worth revisiting for less-trusted users
- Free OCR expects an item's name and price on the same row, or the price on the
  next one; a longer wrapped name loses its first part
- A receipt photographed sideways or upside down isn't turned for Free OCR
- OpenAI and other providers aren't built, but would follow the existing
  `ReceiptParserStrategy` shape
- A subscription covers one payer and a fixed split only — switch a
  specific generated occurrence to Multiple payers by hand if needed
- A user without a stored `profiles.time_zone` falls back to `Europe/Rome`
  for scheduled subscriptions until they sign in or set one in Settings
- Claim-guest links trust possession of the link, same model as the general
  group invite link
- PDF export goes through the browser's print dialog, not a one-tap download
- A budget's history is measured against today's amount, since a change
  to a budget isn't recorded
- A snapshot recorded before category tracking existed has no category
  breakdown for its days, only the original totals

## Security notes

- Every table has row-level security scoped explicitly `to authenticated` for
  "members of the same group" (and table DML is revoked from `anon`; note
  that `alter default privileges` only covers tables created by migrations,
  not tables created directly in the Supabase dashboard) — see the policies
  in `schema.sql`.
- Deleting an `auth.users` row nulls `created_by` audit columns, but fails
  loudly with a foreign-key error if the account still has bill, share, or
  payment history (so shares are never silently dropped); any future
  self-serve account deletion will need an explicit anonymise/transfer step.
- Each person's own Gemini/Claude API key (if they use one) lives only in
  their browser's local storage, entered once in Settings → Receipt scan — sent
  directly from their browser to that provider, never through Supabase,
  never shared with anyone else in the group.
- Group names and invite codes are only visible to members; joining a group
  goes through the `join_group_by_code()` Postgres function so `groups`
  itself doesn't need to be publicly readable.
- Five database functions can be called signed out, all for a bill's pick link:
  `open_pick_link()`, `claim_pick_link()`, `pick_by_link()`, `finish_by_link()` and
  `leave_pick_link()`. The link is a random UUID that only the group's members can
  read. It shows that one bill's title, items, prices and payers, and the names
  and avatars of those who take part, and lets a phone pick as somebody who hasn't picked yet; nothing
  else of the group. It stops working when everything is settled, when somebody turns
  it off, or after 7 days; once settled, a phone sees only its own part. A phone can
  change only the picks of the person it claimed, by a key kept in `bill_pickers`,
  which no one can read through the API. Somebody with an account is told when they
  are picked for like this.
- No other database function can be called signed out, and trigger
  functions can't be called through the API at all. Neither can
  `generate_due_recurring_bills()`, which makes every group's due
  subscription bills: only the hourly scheduled job runs it, and the app
  goes through `process_due_recurring_bills()`, which checks membership. Signed-in users can
  call the rest, each of which checks group membership (or admin rights)
  itself.
- Writes are narrowed by column, not just by row: a member can only rename
  a group (never change its admin, invite code, or personal flag directly),
  can edit guests but no other real member's membership, and can only
  change their own avatar in a group (the admin can change anyone's
  avatar there, and nothing else, through `set_member_avatar()`). Joining, leaving, claiming a guest,
  and admin changes all go through the functions above — see
  `supabase/migrations/20260925040000_security_hardening.sql`.
- Push endpoints, encryption keys, preferences, and per-group mutes are
  strictly owner-only under RLS; `push_outbox`, `budget_alert_sent`,
  `claim_push_outbox()`, and `evaluate_group_budget_alerts()` have all
  privileges revoked from `public`, `anon`, and `authenticated`. The
  `send-push` Edge Function verifies either `x-push-worker-secret`
  (constant-time compare against `PUSH_WORKER_SECRET`) for cron dispatch or a
  valid user JWT restricted strictly to that caller's own `test_push` row.
- Supabase's leaked-password protection (checking new passwords against
  HaveIBeenPwned) needs the Pro plan; on the Free plan, the minimum
  password length and character rules under **Authentication → Providers →
  Email** are what's available.
