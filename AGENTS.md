# capycoins — Technical Specification

Status: describes the code in this repository at commit `cc7e58c` (branch `main`).
Database: §8 records the live Supabase schema as dumped on 2026-11-29.
Audience: engineers or agents who need to change the game, the sync protocol, or the database without breaking existing players.

---

## 1. What this project is

capycoins is a static browser arcade hosted on GitHub Pages. Players play small HTML5/Canvas minigames and earn a virtual currency called **capycoins**.

- **100 cents = 1 capycoin.** All internal amounts and database columns are in cents. The UI divides by 100 only for display.
- There are seven games: Capybara Clicker, Capybara Catch, Capybara Dash, Capybara Stack, Capybara Fisher, Whack-A-Capy, and Daily Spin.
- Playing signed out stores progress in `localStorage` only.
- Signing in makes Supabase authoritative. The browser sends *deltas* to a Postgres RPC; the server validates, rate-limits, and records every claim.
- There is no build step, bundler, package manager, or server-side rendering. HTML, CSS, and JavaScript are served as-is.

The site is deliberately cozy and playful. Preserve the visual language (cream cards, cocoa borders, Chewy/Fredoka fonts, capybara art) when changing pages.

---

## 2. System at a glance

```
┌──────────────────────────────────────────────────────────────┐
│ Browser                                                      │
│                                                              │
│  index.html / play.html / leaderboard.html / help.html       │
│  games/*.html                                                │
│                                                              │
│  localStorage wallet ──► account.js ──► Supabase JS client   │
│         ▲                    │                    │           │
│         │                    │                    │           │
│  game addCents()             │                    ▼           │
│  game best/stats keys        │          Supabase (Postgres)   │
│                              │          ┌───────────────────┐ │
│                              └─────────►│ secure_sync_      │ │
│                                         │ progress() RPC    │ │
│                                         └───────────────────┘ │
│                                         profiles              │
│                                         capycoin_claims       │
│                                         capycoin_rate_buckets │
│                                         capycoin_daily_spins  │
└──────────────────────────────────────────────────────────────┘
```

External dependencies:

| Dependency | Use |
|---|---|
| Supabase project `iuvkbvfgrpxcjunizlde` | Auth and Postgres |
| `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2` | Supabase browser client, pinned |
| Google Fonts (`Chewy`, `Fredoka`) | Display and body fonts |
| GitHub Pages | Static hosting from `main` root |

The Supabase **publishable** key in `supabaseClient.js` is public by design. Never commit a service-role key. Authority comes from RLS, column grants, and the RPC, not from hiding the key.

---

## 3. Repository map

| Path | Purpose |
|---|---|
| `index.html` | Landing page, auth dialog, capybara boop, theme toggle, wallet teaser |
| `play.html` | Dashboard: balance, 7-day chart, stats, game cards, reset button |
| `leaderboard.html` | Top-50 leaderboard via `get_leaderboard` / `get_my_rank` RPCs |
| `help.html` | Static player-facing rules and FAQ |
| `games/capybara_clicker.html` | Clicker game, 5¢ per click, macro check |
| `games/capybara_catch.html` | Falling-fruit catcher, 50¢ per point |
| `games/capybara_dash.html` | Endless runner, 200¢ per 5 seconds survived |
| `games/capybara_stack.html` | Orange stacker, 6–15¢ per orange plus bonuses |
| `games/capybara_fisher.html` | Fishing and inventory selling, 5–1000¢ loot |
| `games/whack_a_capy.html` | 60-second whack game, combo scoring, bombs |
| `games/capybara_spin.html` | Daily prize wheel, 3–15 capycoins once per local day |
| `account.js` | Local wallet, Supabase profile, claim/sync protocol, username dialog |
| `auth.js` | Sign-up, sign-in, sign-out wrappers |
| `supabaseClient.js` | Supabase URL, publishable key, client options |
| `format.js` | `CapyFormat.cc()` compact amounts and `CapyFormat.exact()` full amounts |
| `theme.js` | Day/night theme from `capycoins_time`, applied before paint |
| `security_hardening.sql` | Idempotent Supabase migration: tables, RLS, grants, RPC, audit |
| `SECURITY.md` | Deployment order, threat model, operational queries |
| `readme.md` | Player-facing project summary |
| `schema.json` | Untracked snapshot of the live database (tables, policies, grants, functions). Not used at runtime. |
| `tests/security-static.test.js` | Static assertions for CSP, RPC usage, SQL controls |
| `tests/anticheat-static.test.js` | Static assertions that games keep `isTrusted` guards |
| `capycoins-autoplay.js` | Readable source of a bookmarklet that automates games. Not loaded by any page; demonstrates that client anti-cheat is bypassable. |
| `.github/workflows/discord.yml` | Discord notifications for repo events. No build or test job. |

There is no `package.json`. The two test files are plain Node scripts.

---

## 4. Page load order and responsibilities

All pages include a restrictive CSP and `referrer` policy. The CSP allows inline scripts because the games are inline; if games are ever moved to external files, remove `'unsafe-inline'` from `script-src`.

Canonical script order on authenticated pages:

```html
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2"></script>
<script src="supabaseClient.js"></script>
<script src="auth.js"></script>          <!-- index.html and play.html only -->
<script src="account.js"></script>
```

Game pages use `../` paths and omit `auth.js`. They load `account.js` with `data-prompt="false"` so a game never opens the username dialog. `leaderboard.html` also uses `data-prompt="false"`.

Page-specific behavior:

- `index.html`: inline theme toggle; auth dialog calls `handleSignIn` / `handleSignUp`; displays local wallet total and signed-in username.
- `play.html`: dashboard reads `capycoins_wallet_v1`; shows 7-day chart from `wallet.days`; hides reset for signed-in users; displays sync status; links to all games.
- `leaderboard.html`: calls `CapyAccount.syncNow()` first when signed in, then `get_leaderboard({ max_rows: 50 })`; refreshes every 60 seconds while visible.
- `help.html`: no Supabase scripts; static rules.
- Game pages: inline game loop first, then shared scripts at the bottom. The game writes to `localStorage` through its own `addCents()`; `account.js` observes the wallet and syncs later.

Theme handling:

- `capycoins_time` is `"day"` or `"night"`.
- `theme.js` sets `document.documentElement[data-time]` in `<head>` to avoid a flash, and listens for cross-tab `storage` changes.
- `index.html` has an equivalent inline implementation.
- Night mode is CSS-only; game canvases are dimmed with a filter.

Amount formatting:

- `CapyFormat.cc(cents)` → `"999.99"`, `"1K"`, `"12.3K"`, `"1.23M"`, `"1B"`, `"1T"`.
- `CapyFormat.exact(cents)` → `"1,234,567.89"`, used for tooltips.
- Pages define a local `CC` alias.

---

## 5. Local storage contract

### 5.1 Wallet

Key: `capycoins_wallet_v1`

```json
{
  "total": 12345,
  "clicks": 42,
  "best": 7,
  "days": { "2026-11-28": 500, "2026-11-27": 11845 },
  "games": { "clicker": 500, "catch": 11845 }
}
```

| Field | Meaning |
|---|---|
| `total` | Current balance in cents |
| `clicks` | Lifetime clicks counted locally |
| `best` | Best clicks per second observed locally |
| `days` | Local-date (`YYYY-MM-DD`) → cents earned that day; pruned to 60 keys |
| `games` | Game key → lifetime cents earned in that game |

Legacy key: `capycoins_clicker_v1` with shape `{ cents, clicks, best }`. Every reader falls back to it if the v1 wallet is absent, mapping `cents` to `total` and to `games.clicker`.

### 5.2 Other localStorage keys

| Key | Shape | Written by |
|---|---|---|
| `capycoins_spin_v1` | `{ last: "YYYY-MM-DD", prize: number }` | Daily Spin |
| `capy_stack_best` | integer string | Capybara Stack |
| `capycoins_dash_best` | integer string | Capybara Dash |
| `capycoins_catch_best` | integer string | Capybara Catch |
| `capycoins_whack_v1` | `{ rounds, whacks, best, streak }` | Whack-A-Capy |
| `capycoins_fisher_bag_v1` | `{ inv: { itemKey: count }, caught: number }` | Capybara Fisher |
| `capycoins_sound` | `"on"` / `"off"` | games with sound |
| `capycoins_time` | `"day"` / `"night"` | theme |
| `capycoins-auth` | Supabase session (managed by SDK) | `supabaseClient.js` |
| `capycoins_clicker_check`, `capycoins_clicker_lock` | timestamps | Clicker macro check |
| `capycoins_sync_v1` | sync metadata, see below | `account.js` |

### 5.3 Sync metadata

Key: `capycoins_sync_v1`

```json
{
  "v": 3,
  "uid": "uuid",
  "base": 12345,
  "clicks": 42,
  "best": 7,
  "days": { "2026-11-28": 500 },
  "games": { "clicker": 500 },
  "stats": { "stack": { "best": 10 } },
  "pending": {
    "id": "uuid",
    "progress": { "total": 0, "clicks": 0, "best": 7, "games": {}, "stats": {} },
    "wallet": { "total": 12345, "clicks": 42, "best": 7, "days": {}, "games": {} },
    "gameStats": { "stack": { "best": 10 } }
  }
}
```

`base`, `clicks`, `days`, `games`, and `stats` are the parts of the local cache the server has already acknowledged. Anything above them is new and is sent as a delta. `pending` is an unacknowledged claim kept until the server returns a snapshot.

`account.js` resets the local wallet and game keys when `meta.uid` differs from the signed-in user, so progress never leaks between accounts on a shared device.

---

## 6. Auth and account lifecycle

Auth is email + password through Supabase:

- Sign-up: `supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: new URL('index.html', window.location.href).href } })`.
- Sign-in: `signInWithPassword`, then redirect to `play.html`.
- Sign-out: `signOut`, then redirect to `index.html`.
- Client options: PKCE flow, persisted session, auto-refresh, URL session detection, storage key `capycoins-auth`.

There is no password-reset flow and no profile page.

On sign-in, `account.js`:

1. Loads or creates the `profiles` row (`select username,total_cents`; insert `{ id }` if missing).
2. Runs a sync.
3. If the profile has no username and the page did not opt out with `data-prompt="false"`, opens the username dialog once per browser session (`sessionStorage.capy_asked`).

Username rules in the client: `^[A-Za-z0-9_]{3,16}$`. The dialog handles Supabase error codes `23505` (taken) and `23514` (invalid). The live database enforces both (unique index on `lower(username)`, check constraint); the repo migration does not (see §14).

Public API on `window.CapyAccount`:

| Member | Meaning |
|---|---|
| `supported` | Supabase client and required methods loaded |
| `user` | Current Supabase user or `null` |
| `profile` | `{ username, total_cents }` or `null` |
| `ready` | Initial session check finished |
| `status` | `"signed-out"`, `"syncing"`, `"saved"`, `"error"` |
| `lastSync` | ISO timestamp of last successful sync |
| `onChange(cb)` | Register a listener |
| `syncNow()` | Force a sync |
| `promptUsername(first)` | Open the username dialog |

Events:

- `capy-account` on `window` whenever account state changes.
- `capy-wallet-changed` on `window` whenever `account.js` rewrites or resets the local wallet. Games listen for this to refresh displayed balances.

### Signed-out behavior

Games work normally and write to `localStorage`. `account.js` marks the account as ready and leaves progress local; it still initializes auth listeners and polling.

**Important:** anonymous/local progress is **not** imported into a newly signed-in account. On the first sync for a user, `account.js` sets the current local values as the baseline, so balance, click and per-game deltas are zero; absolute values (best scores, whack best/streak, spin state) are still sent. The local wallet is then replaced by the server snapshot. This prevents a user from manufacturing a local balance and attaching it to an account. The help page currently says the opposite; see §14.

---

## 7. Sync protocol

### 7.1 When sync runs

- Every 5 seconds while the page is visible and a user is signed in. It syncs if the local signature changed, or every 6th tick (~30 seconds) regardless.
- On `visibilitychange` when the page becomes hidden.
- On `pagehide`.
- Immediately after sign-in / session restore.
- Manually from `CapyAccount.syncNow()`, including from the leaderboard page.

Only one sync runs at a time (`syncing` flag).

### 7.2 Claim construction

`account.js` computes a pending claim from the local wallet and game stats:

```js
{
  id: crypto.randomUUID(),
  progress: {
    total:  max(0, wallet.total - meta.base),
    clicks: max(0, wallet.clicks - meta.clicks),
    best:   wallet.best,
    games:  positive deltas of wallet.games vs meta.games,
    stats:  per-game deltas / bests, see below
  },
  wallet: snapshot of the wallet at claim time,
  gameStats: snapshot of game stats at claim time
}
```

Stats rules:

- `stack`, `dash`, `catch`: send absolute `best`.
- `whack`: send `rounds` and `whacks` deltas, absolute `best` and `streak`.
- `fisher`: send `caught` delta and signed per-item `inv` deltas. Items sold locally disappear, so the delta is computed over the union of local and baseline keys.
- `spin`: send absolute `{ last, prize }`.

The pending claim is written to `capycoins_sync_v1` **before** the RPC. If the response is lost, the retry reuses the same UUID; the database recognizes it and returns the current snapshot instead of paying twice.

### 7.3 RPC call

```js
client.rpc('secure_sync_progress', {
  p_claim_id: pending.id,
  p_games: progress.games,
  p_clicks: progress.clicks,
  p_best: progress.best,
  p_stats: progress.stats,
  p_tz_offset: new Date().getTimezoneOffset()
})
```

`p_tz_offset` is minutes behind UTC (negative east of UTC). The server clamps it to ±840 and uses it only to choose the `days` chart key.

If the RPC errors because `p_tz_offset` is unknown (older migration), `account.js` deletes that parameter and retries once. This is a compatibility fallback, not a normal path.

### 7.4 Response and merge

The RPC returns a snapshot:

```json
{
  "total_cents": 12345,
  "clicks": 42,
  "best_cps": 7,
  "days": { "2026-11-28": 500 },
  "games": { "clicker": 500 },
  "game_stats": { "stack": { "best": 10 } }
}
```

`applySnapshot` must not lose earnings made while the request was in flight:

1. Start from the server `days` and `games`.
2. Add any local increase over the claim-time snapshot (`wallet - pending.wallet`).
3. Write `total = snapshot.total_cents + max(0, currentLocal.total - claimTime.total)`.
4. Write `clicks` the same way.
5. Write `best = max(local best, snapshot.best_cps)`.
6. Prune `days` to the newest 60 keys.
7. Hydrate game stats:
   - `spin` is always hydrated because the spin page reads it live.
   - On non-game pages, `stack`, `dash`, `catch` take the higher best; `whack` takes maxima for rounds, whacks, best and streak; `fisher` is replaced with the server bag.
   - On game pages, those stats are left alone because the running game holds its own in-memory copy.
8. Update meta baselines to the server snapshot. On game pages, the stats baseline stays what the device sent.
9. Emit `capy-wallet-changed` and `capy-account`.

A successful sync sets `status = "saved"` and `lastSig` to the current local signature. An error sets `status = "error"` and leaves the pending claim in place for the next attempt.

### 7.5 Multi-device behavior

- Server balance is authoritative.
- Each device keeps its own local baseline; deltas are added to the server total.
- `days` and `games` are accumulated server-side.
- `game_stats` bests are maxima; counters are accumulated.
- A second device sees the server snapshot after its first sync. If both devices play concurrently, both sets of deltas are added.

---

## 8. Server data model

The canonical migration is `security_hardening.sql`. It is idempotent and safe to re-run.

§8.1–8.3 describe the **live** Supabase database, dumped on 2026-11-29. Where the migration differs, the live value is shown and the gap is noted; the live database is authoritative for the deployed site, the migration for a fresh project.

### 8.1 Tables

**`public.profiles`**

All columns are `not null` except `username`.

| Column | Live type | Default | Notes |
|---|---|---|---|
| `id` | uuid | — | PK; FK `auth.users(id)` on delete cascade |
| `username` | text | — | Nullable; live enforces `username_format` (`^[A-Za-z0-9_]{3,16}$`) and unique index `profiles_username_key` on `lower(username)`. The migration creates neither. |
| `total_cents` | bigint | 0 | Live check `total_cents >= 0`; not in the migration |
| `created_at` | timestamptz | `now()` | Live only; not in the migration |
| `updated_at` | timestamptz | `now()` | Live only; not in the migration, and no trigger updates it (§14) |
| `clicks` | integer | 0 | Live is `integer`; the migration declares `bigint` (§14) |
| `best_cps` | integer | 0 | Capped at 25 by the RPC |
| `game_stats` | jsonb | `'{}'` | Nested stats |
| `days` | jsonb | `'{}'` | Local-date → cents |
| `games` | jsonb | `'{}'` | Game key → cents |

**`public.capycoin_claims`** — audit trail and idempotency ledger.

| Column | Live type | Notes |
|---|---|---|
| `user_id` | uuid | PK part; FK `auth.users(id)` cascade |
| `claim_id` | uuid | PK part |
| `created_at` | timestamptz | not null, default `clock_timestamp()` |
| `requested` | jsonb | not null, default `'{}'` |
| `awarded` | jsonb | not null, default `'{}'` |
| `rejected` | jsonb | not null, default `'{}'` |
| `awarded_cents` | bigint | not null, default 0 |

Index `capycoin_claims_user_created_idx` on `(user_id, created_at desc)`.

**`public.capycoin_rate_buckets`** — per-user, per-game token bucket.

| Column | Live type | Notes |
|---|---|---|
| `user_id` | uuid | PK part; FK `auth.users(id)` cascade |
| `game` | text | PK part; check `capycoin_rate_game` in `clicker,catch,dash,stack,fisher,whack` (`spin` is not bucketed) |
| `tokens` | numeric | not null, default 0 |
| `updated_at` | timestamptz | not null, default `clock_timestamp()` |

**`public.capycoin_daily_spins`** — one row per user per UTC day.

| Column | Live type | Notes |
|---|---|---|
| `user_id` | uuid | PK part; FK `auth.users(id)` cascade |
| `spin_day` | date | PK part (UTC date) |
| `claim_id` | uuid | not null; not unique and not part of the PK |
| `prize_cents` | integer | not null |
| `created_at` | timestamptz | not null, default `clock_timestamp()` |

**Legacy tables.** Present and RLS-enabled, unused by current code. Do not add code that depends on them.

- `daily_earnings(user_id uuid → profiles, day date, cents bigint not null default 0; PK (user_id, day))`
- `game_earnings(user_id uuid → profiles, game text, cents bigint not null default 0; PK (user_id, game))`
- `giveaway_credits(id bigint identity PK, giveaway text not null, user_id uuid → profiles, amount_cents bigint not null check > 0, created_at timestamptz not null default now(), unique (giveaway, user_id))`

No triggers exist in the live database.

### 8.2 RLS and grants

RLS is enabled on all seven tables; none force RLS.

Policies:

- `profiles_select_own`: select where `id = auth.uid()`.
- `profiles_insert_own_empty`: insert only with `id = auth.uid()` and all balance/stat fields zero or empty.
- `profiles_update_own_username`: update where `id = auth.uid()`.
- `read own daily earnings`, `read own game earnings`: select on the two legacy tables where `auth.uid() = user_id`.
- `capycoin_claims`, `capycoin_rate_buckets`, `capycoin_daily_spins`, and `giveaway_credits` have no policies.

Live grants:

- `profiles`: `authenticated` has `select`, `insert`, and the `update (username)` column grant only. No table-wide update; balance and stats are RPC-only. `anon` has none. `service_role` has only `maintain, references, trigger, truncate`, so even the service role cannot read rows directly.
- `capycoin_claims`, `capycoin_rate_buckets`, `capycoin_daily_spins`: no grants to `anon` or `authenticated`; only `postgres` can read or write.
- `daily_earnings`, `game_earnings`: `authenticated` has `select` (RLS limits it to own rows), `anon` none. Legacy.
- `giveaway_credits`: no grants to `anon` or `authenticated`. Legacy.

`secure_sync_progress` is `security definer`, has a fixed `search_path`, and execute is granted only to `authenticated` (and `postgres`).

- `get_leaderboard(max_rows integer)` and `get_my_rank()` are security definer, stable, and present live. `anon` and `authenticated` may execute `get_leaderboard`; only `authenticated` may execute `get_my_rank`.
- `add_cents` and `sync_progress` still exist but their execute privilege is revoked from `public`, `anon`, and `authenticated`. Do not re-enable them.
- `jsonb_add_inventory(jsonb, jsonb)` is a legacy immutable helper with the default ACL, so `PUBLIC` (including `anon`) can execute it. No current caller.

### 8.3 Helper functions

- `_capy_progress_snapshot(uid)` returns the six profile fields as JSON. Security definer, stable; execute revoked from browser roles.
- `_capy_merge_game_stats(old, delta)` merges stats. Security invoker, immutable; execute revoked from browser roles:
  - `stack`, `dash`, `catch`: `best` is a maximum.
  - `whack`: `rounds` and `whacks` accumulate; `best` and `streak` are maxima.
  - `fisher`: `caught` accumulates; `inv` is a signed per-item delta, clamped at 0, with item keys restricted to `^[A-Za-z0-9_]{1,32}$`.
  - `spin`: replaced wholesale by the incoming object.
- `jsonb_add_inventory(base, delta)` is a legacy signed jsonb merge helper; no current caller, still executable by `PUBLIC`. Do not use it in new code.

---

## 9. `secure_sync_progress` algorithm

Signature:

```sql
secure_sync_progress(
  p_claim_id uuid,
  p_games jsonb default '{}',
  p_clicks bigint default 0,
  p_best integer default 0,
  p_stats jsonb default '{}',
  p_tz_offset integer default 0
) returns jsonb
```

Step by step:

1. **Auth check.** `auth.uid()` must be non-null, else SQLSTATE `28000`.
2. **Claim id check.** `p_claim_id` must be non-null, else `22023`.
3. **Payload validation.**
   - `p_games` must be a JSON object and at most 2048 bytes of text.
   - `p_stats` must be a JSON object and at most 16384 bytes of text.
4. **Local day.** Clamp `p_tz_offset` to ±840 minutes, subtract it from `clock_timestamp()`, convert to UTC, take the date. This is only the `days` bucket key.
5. **Serialize per account.** `pg_advisory_xact_lock(hashtextextended(uid::text, 0))` prevents parallel tabs from racing a token bucket.
6. **Ensure profile.** `insert into profiles (id) values (uid) on conflict do nothing`.
7. **Idempotency.** If `(user_id, claim_id)` already exists in `capycoin_claims`, return the current snapshot immediately.
8. **Daily ceiling.** Sum `awarded_cents` for claims since `date_trunc('day', now)`; remaining = `max(0, 50000 - used)`. The ceiling is 50,000 cents (500 capycoins) per UTC day.
9. **Per game.** For each key in `p_games`:
   - Key must be one of `clicker, catch, dash, stack, fisher, whack, spin`.
   - Value must be a JSON number whose text matches `^[0-9]{1,7}$` (positive integer, at most 7 digits).
   - Invalid entries go into `rejected` and are skipped.
   - `requested = min(requested, 1_000_000)`.
   - `spin` is handled separately (step 10).
   - Other games use a token bucket (step 11).
   - `award = least(requested, floor(available), daily_remaining)`.
   - If `award < requested`, the shortfall is recorded in `rejected`.
   - If `award > 0`, add it to `awarded`, add to the profile's `games[game]`, and subtract from `daily_remaining`.
   - For `clicker`, `award` must be a multiple of 5; otherwise award 0. Server clicks are derived as `award / 5`.
10. **Spin.**
    - Accepted prizes: `300, 400, 500, 600, 800, 1000, 1200, 1500` cents (3–15 capycoins).
    - Insert `(user_id, UTC date, claim_id, prize)` into `capycoin_daily_spins` with `on conflict do nothing`.
    - Only a newly inserted row pays; a second spin on the same UTC day pays 0.
    - Award is capped by `daily_remaining`.
11. **Token buckets.** Rates are cents per minute with a one-minute burst:

    | Game | Rate | Burst |
    |---|---:|---:|
    | `clicker` | 3000 | 3000 |
    | `catch` | 6000 | 6000 |
    | `dash` | 2400 | 2400 |
    | `stack` | 5000 | 5000 |
    | `fisher` | 4000 | 4000 |
    | `whack` | 10000 | 10000 |

    `available = min(burst, tokens + rate * minutes_since_update)`. After the award, `tokens = max(0, available - award)`.
12. **Profile update.**
    - `total_cents += total_award`
    - `clicks += click_award`
    - `best_cps = greatest(best_cps, clamp(p_best, 0, 25))`
    - `days[local_day] += total_award` only when `total_award > 0`
    - `game_stats = _capy_merge_game_stats(game_stats, p_stats)`
13. **Audit.** Insert the claim row with `requested`, `awarded`, `rejected`, and `awarded_cents`.
14. **Return** `_capy_progress_snapshot(uid)`.

Notable behavior:

- **`p_clicks` is accepted but currently ignored.** Lifetime clicks only increase through clicker awards (`award / 5`). If you need non-clicker click counts, change the RPC deliberately.
- `best_cps` is capped at 25 server-side regardless of what the client sends.
- A rejected claim still creates an audit row, which is how abuse is reviewed.
- A retry with the same claim id returns the snapshot without re-awarding.

---

## 10. Game economy and mechanics

All payouts are in cents. The table is the quick reference; details follow.

| Game | Client constant | Payout | Best/stat key | Server game key |
|---|---|---|---|---|
| Clicker | `PER = 5` | 5¢ per click | `wallet.best` (CPS) | `clicker` |
| Catch | `CENTS_PER_POINT = 50` | 50¢ per point | `capycoins_catch_best` | `catch` |
| Dash | `REWARD_EVERY = 5`, `REWARD_CENTS = 200` | 200¢ per 5s survived | `capycoins_dash_best` | `dash` |
| Stack | `SIZES` base 15/10/6 | base + 25¢ perfect + 100¢ every 5 | `capy_stack_best` | `stack` |
| Fisher | `LOOT[].c` 5–1000 | loot value on sale | bag `caught`/`inv` | `fisher` |
| Whack | `VALUE`, `COMBO_STEP`, `BOMB_PENALTY` | 50/80¢ + combo, −150¢ bomb | `capycoins_whack_v1` | `whack` |
| Spin | `SLICES` | 3–15 capycoins | `capycoins_spin_v1` | `spin` |

### Capybara Clicker

- 5¢ per click. Space/Enter also clicks.
- Tracks best clicks per second locally.
- Macro check: more than 25 CPS for 3 seconds, or 10 minutes of active clicking, opens a 10-second check. Ignoring it locks clicking for 2 minutes.
- Saves every 25 clicks and every 3 seconds; saves on hide/pagehide.
- Server rate 3000¢/min, burst 3000; awards must be multiples of 5.

### Capybara Catch

- 5 lives. Miss 5 fruits and the round ends.
- Fruit values: orange/strawberry 1, lemon 2, blueberry/peach 3, blackberry 4, mango 5, grapefruit 10 points.
- 1 point = 50¢. Payout happens at round end.
- Fall speed and spawn rate increase with score.
- Server rate 6000¢/min, burst 6000.

### Capybara Dash

- Endless runner; jump thorn bushes.
- 200¢ every 5 seconds survived.
- Score is `floor(distance * 0.04)`; best score is stored locally.
- Server rate 2400¢/min, burst 2400.

### Capybara Stack

- Drop swinging oranges onto the capybara's head.
- Base value by size: small 15¢ (28% chance), normal 10¢ (44%), big 6¢ (28%).
- Perfect drop (within 20% of the orange width): +25¢ and steadies the tower.
- Every 5 oranges: +100¢.
- Topples if the overlap is too small or the tower leans too far.
- Server rate 5000¢/min, burst 5000.

### Capybara Fisher

- Cast, wait for a strong bob, reel within the bite window.
- Clicking too early spooks the fish; waiting too long lets it escape.
- Loot goes into `capycoins_fisher_bag_v1`; selling converts items to cents. `caught` increments on catch; `games.fisher` increments on sale.
- Loot table (cents): leaf 5, bronze 10, silver 15, gold 20, sparkle 50, rock 75, orange 100, pot 150, lily 200, log 300, bone 350, shell 400, crystal 425, pearl 500, jewel 500, shark tooth 1000.
- Server rate 4000¢/min, burst 4000.

### Whack-A-Capy

- 60-second rounds.
- Capybara 50¢, shy capybara 80¢.
- Combo adds 6¢ per consecutive hit, up to +60¢.
- Bomb penalty −150¢.
- `score` is the round payout; paid at round end, and on page close mid-round.
- Stats: `rounds`, `whacks`, `best`, `streak`.
- Server rate 10000¢/min, burst 10000.

### Daily Spin

- 12 equal slices: `[3, 5, 3, 8, 4, 12, 3, 6, 5, 15, 4, 10]` capycoins.
- One spin per **local** day on the client; server enforces one per **UTC** day.
- Paid immediately when the spin starts, before the animation, so reloading cannot grant a second spin.
- Server accepts only the matching cent values `[300,400,500,600,800,1000,1200,1500]`.

---

## 11. Security model

### Trust boundaries

- The browser, `localStorage`, game JavaScript, and `event.isTrusted` are **not** security boundaries.
- The server treats all client amounts as claims, not facts.
- The publishable Supabase key is public. RLS and RPC grants are the boundary.

### Controls

- Balance and stats can only change through `secure_sync_progress`.
- Direct profile updates are limited to the `username` column.
- Claims are deduplicated by `(user_id, claim_id)`.
- Per-account advisory lock serializes concurrent claims.
- Per-game token buckets limit automation.
- Global daily ceiling: 50,000¢ (500 capycoins) per UTC day.
- Clicker awards must be multiples of 5.
- `best_cps` is capped at 25.
- Claim payloads are size-limited.
- `capycoin_claims` is the audit trail; rows with non-empty `rejected` are suspicious.
- Every page has a restrictive CSP and `no-referrer`.

### Client-side anti-cheat (defense in depth only)

- Every game has `!e.isTrusted` guards on input handlers that start, advance, or cash out a run.
- The clicker also has the macro check.
- `tests/anticheat-static.test.js` asserts the guards exist and that the game files do not contain the bookmarklet's strippable literal `isTrusted===false`.
- `capycoins-autoplay.js` demonstrates that a bookmarklet can still automate all games, including rewriting the clicker page to remove its guard. Do not treat these guards as real protection.

### Explicit limitation

No static browser game can prove a human played it. The server bounds what automation can extract and leaves evidence, but cannot prevent automation. Stronger resistance would require server-issued game sessions or replay verification, not more JavaScript checks.

### Operations query

```sql
select user_id, created_at, requested, awarded, rejected
from public.capycoin_claims
where rejected <> '{}'::jsonb
order by created_at desc
limit 100;
```

Tune rates from legitimate-play data, not from client requests.

---

## 12. Tests and CI

Run from the repository root:

```sh
node tests/security-static.test.js
node tests/anticheat-static.test.js
```

`security-static.test.js` checks:

- `account.js` uses `secure_sync_progress` and not `add_cents` / `sync_progress`.
- The pending claim and `crypto.randomUUID` are present.
- `p_tz_offset` is sent.
- Auth redirect uses `new URL('index.html', window.location.href)`.
- Every HTML file has a CSP and a `no-referrer` referrer policy.
- Supabase JS is pinned (no bare `@supabase/supabase-js@2`).
- Every inline script parses as JavaScript.
- The migration contains RLS, the username column grant, the claims table, the advisory lock, the 50,000 ceiling, the legacy function revokes, `p_tz_offset`, and the stats merge helper.
- No `.js`, `.html`, or `.sql` file contains the literal `service role` / `service-role` (a proxy for a leaked key).

`anticheat-static.test.js` checks the minimum count of `!e.isTrusted` guards per game:

| Game | Minimum |
|---|---:|
| Catch | 4 |
| Clicker | 3 |
| Dash | 2 |
| Fisher | 4 |
| Spin | 2 |
| Stack | 2 |
| Whack | 4 |

CI currently only runs the Discord notification workflow. Tests are not run automatically; run them manually before deploying.

---

## 13. Deployment and operations

Hosting is GitHub Pages from the repository root on `main`. There is no build artifact.

Deployment order for a security-related change:

1. Back up the Supabase project.
2. Run `security_hardening.sql` in the Supabase SQL editor. It is idempotent.
3. Confirm authenticated users cannot execute `add_cents` or `sync_progress`.
4. Deploy the matching HTML and `account.js` together.
5. Test sign-up, sign-in, username changes, every game, cross-device sync, and the leaderboard with a non-admin account.

Do not deploy the client first. It intentionally has no insecure fallback and cannot save signed-in progress until the migration exists.

Supabase client configuration lives in `supabaseClient.js`:

```js
const SUPABASE_URL = 'https://iuvkbvfgrpxcjunizlde.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_...';
```

These values are public. Never add a service-role key to this repository.

Rollback: revert the client and re-run the previous migration. The migration preserves profile data; it does not drop tables or delete claims.

---

## 14. Known gaps and inconsistencies

These are real issues in the current tree. Fix them deliberately, not accidentally.

1. **Leaderboard SQL is missing from the repo.** `leaderboard.html` calls `get_leaderboard` and `get_my_rank`, and its error text references `supabase_leaderboard.sql`, but no such file exists. The functions are present in the live database (§8.2). A fresh deployment from this repo will not have a working leaderboard.
2. **The migration is not a full bootstrap.** It does not create `profiles.created_at` / `updated_at`, the `total_cents >= 0` check, the `username_format` check, or the `profiles_username_key` unique index on `lower(username)` — all of these exist live. It also cannot change existing column types: the live `profiles.clicks` is `integer`, while the migration declares `bigint`. On a fresh project, add the missing columns, check, and index before deploying the leaderboard.
3. **`p_clicks` is ignored by the RPC.** `account.js` sends click deltas, but the server derives clicks only from clicker awards. Non-clicker clicks never reach `profiles.clicks`.
4. **Help text contradicts the sync code.** `help.html` says signed-out progress saves to the account on the next sign-in. `account.js` deliberately discards anonymous local progress and replaces it with the server snapshot. Either fix the copy or implement an explicit, bounded import flow.
5. **Spin day is local on the client, UTC on the server.** Near midnight, a player may be allowed to spin locally but rejected by the server, or vice versa. The client shows "today's prize" from local storage.
6. **Client anti-cheat is bypassable.** `capycoins-autoplay.js` is a working demonstration. Server rate limits are the real control.
7. **Duplicate `id="g-catch"` in `play.html`.** The Whack-A-Capy card reuses `g-catch`, so `document.getElementById('g-catch')` returns the Catch card. Whack earnings are never displayed, and the Catch card may show the wrong value. There is no `g-whack`.
8. **`status = "partial"` is dead code.** `play.html` handles it, but `account.js` never sets it.
9. **`schema.json` is an untracked live snapshot and can drift.** §8 records the live schema as of 2026-11-29. `schema.json` still includes legacy tables and functions (`daily_earnings`, `game_earnings`, `giveaway_credits`, `add_cents`, `sync_progress`) that are not part of the current client path. Do not treat it as the source of truth; `security_hardening.sql` is.
10. **`updated_at` is not maintained.** The leaderboard tie-break uses `profiles.updated_at`, but no trigger or RPC updates it, so it stays at row creation time. If intended as a tie-break, add a trigger or update it in the RPC.
11. **No automated test job.** The two static test scripts are manual. A typo in an inline script will be caught only if someone runs them.
12. **No password reset or account management UI.** Supabase handles auth, but the app exposes only sign-up, sign-in, sign-out, and username changes.

---

## 15. Change guide

### Add a new game

1. Create `games/<name>.html` with:
   - the standard CSP and `no-referrer` meta tags;
   - `theme.js`, `format.js`, the pinned Supabase script, `supabaseClient.js`, and `account.js` with `data-prompt="false"`;
   - a shared wallet writer that updates `total`, `days[localDate]`, and `games[<name>]`;
   - `!e.isTrusted` guards on every input handler that starts, advances, or cashes out;
   - a game-specific best/stat key if needed.
2. Add the game key to `GKEYS` in `account.js` and to the stats delta/hydrate logic if it has persistent stats.
3. Add the game name to the allowed list and `case` in `secure_sync_progress`, and to the `capycoin_rate_buckets` check constraint.
4. Add a card to `play.html` (with a unique `g-<name>` id) and a section to `help.html`.
5. Add the file and guard count to `tests/anticheat-static.test.js`.
6. Run both tests. Deploy the SQL first, then the page.

### Change a payout

Edit the game's constant and the matching server rate/burst (or spin prize list). Keep the client and server consistent. Re-run the SQL migration, update `help.html`, and run the tests. Do not raise server limits just because a client asks for more.

### Change the sync protocol

Change `account.js` and `security_hardening.sql` together. Preserve:

- the persistent `p_claim_id` and dedupe check;
- the advisory lock;
- `p_tz_offset` (or update the client fallback);
- the snapshot shape (`total_cents`, `clicks`, `best_cps`, `days`, `games`, `game_stats`);
- the in-flight merge in `applySnapshot`.

Update `tests/security-static.test.js` if it asserts the changed strings.

### Change the database schema

Edit `security_hardening.sql` idempotently (`create table if not exists`, `add column if not exists`, `create or replace function`, drop/recreate policies). Re-run it on a backup. Update `SECURITY.md` and `readme.md` if deployment order or player behavior changes. If you rely on `schema.json`, regenerate it; do not hand-edit it.

### Change username rules

Update `NAME_RE` in `account.js` **and** both live database objects: the `username_format` check and the `profiles_username_key` unique index on `lower(username)`. The migration creates neither; add them to `security_hardening.sql` so a fresh project matches.

---

## 16. Conventions and invariants

- **Cents everywhere** until display. Never store capycoins as floats in the wallet or database.
- **Wallet writes are read-modify-write** on `capycoins_wallet_v1`; keep the `days` map pruned to 60 keys.
- **Do not overwrite the whole wallet from a game page** after `account.js` has synced. Games add deltas; `account.js` reconciles with the server.
- **Claim ids are UUIDs and never reused** for a different claim.
- **Server is authoritative for signed-in users.** The client may cache, but must not assume its value won.
- **Keep the CSP and referrer tags** on every HTML page; the static test enforces them.
- **Pin the Supabase JS version.** The static test rejects the unpinned `@2` form.
- **Inline scripts are currently allowed.** If you move game code to external files, tighten the CSP and update the test.
- **Accessibility:** keep `aria-label`s on canvas/stat regions, `role="status"`/`aria-live` on dynamic messages, and `prefers-reduced-motion` handling where animations exist.
- **No new dependencies** unless they replace a meaningful amount of code. The project has deliberately stayed dependency-free apart from Supabase and fonts.

---

## 17. Glossary

| Term | Meaning |
|---|---|
| capycoin | Display currency; 1 capycoin = 100 cents |
| cent | Smallest unit; all DB and wallet amounts |
| claim | One sync request identified by a UUID |
| snapshot | Server profile state returned by the RPC |
| delta | Amount earned since the last acknowledged baseline |
| baseline (`meta.base`, etc.) | Local record of what the server has already accepted |
| token bucket | Per-game rate limiter: refill rate + burst cap |
| daily ceiling | 50,000 cents awarded per user per UTC day |
| legacy key | `capycoins_clicker_v1`, pre-wallet format |
| game page | Any HTML file under `games/`; detected by `IS_GAME` |
| signed-in | Supabase session present; server authoritative |
| signed-out | No session; `localStorage` only |
