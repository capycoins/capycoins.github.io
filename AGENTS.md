# AGENTS.md

Guidance for AI coding agents (and humans) working on the Capycoins site.
Read this before changing code.

## What this project is

A static site of capybara browser games on GitHub Pages
(`capycoins/capycoins.github.io`, served at `https://capycoins.github.io/`).
There is no build step: edit the HTML, CSS and JS files directly. The backend
is a single Supabase project that all Capycoins sites share (login, balance,
leaderboard).

Related repos: `capycoins/scioly`, `capycoins/scioly.rocks` and
`capycoins/capycoins.bot`. They use the same Supabase project, so a backend
change can break them. Check them before changing or removing anything in the
database.

## Repo layout

```
index.html        landing page
play.html         game hub
christmas.js      seasonal switch (see below)
christmas.css     seasonal styles, scoped under .xmas
games/            one HTML file per game
images/           all images, individual .png files
```

Rules for files:

- Images live in `images/` as individual `.png` files. Christmas art is named
  `Xmas/Xmas_<Name>.png`.
- Games are self-contained HTML files in `games/`. Reference shared files with
  relative paths such as `../christmas.js` and `../images/...`.
- When delivering several changed files as a bundle, keep the repo folder
  structure inside the ZIP.

## Seasonal events (Christmas)

- `christmas.js` is on automatically **1 Dec to 6 Jan**. It adds an `xmas`
  class to `<html>` and sets `window.CapyXmas.on`.
- URL overrides: `?xmas=on`, `?xmas=off`, `?xmas=reset`.
- Christmas styling goes in `christmas.css` under the `.xmas` selector. Games
  should check `window.CapyXmas.on` for event-only content, never the date
  directly.
- Christmas loot in Capybara Fisher stays sellable after the event ends. Do
  not remove event items from inventories when the event finishes.
- To end the event cleanly: leave the files in place (they switch themselves
  off), and only remove assets when asked.

## Backend: Supabase

Project name: `capycoins`. Postgres schemas:

| Schema | Purpose |
| --- | --- |
| `public` | profiles, earnings, daily spins, claims, rate buckets, partner sites, leaderboard functions |
| `discord` | Discord bot data |
| `scioly` | Science Olympiad practice (questions, answers, attempts, settings) |
| `scioly_rocks` | Rocks and Minerals practice |

When you add a table in a custom schema, make sure the schema is exposed in the
Supabase API settings, and enable RLS on the table.

### Security rules (important)

The site is public and anyone can copy it, so **the browser is never trusted**.
All security lives in the database and Edge Functions.

1. **Never put secrets in the repo or in client code.** That includes the
   `service_role` key, the Discord bot token and any API keys. Only the
   Supabase URL and the publishable key may appear in the site.
2. **Enable RLS on every table**, in every schema. A table without RLS is open
   to anyone holding the publishable key.
3. **Players must not be able to write their own balance.** Do not add
   `UPDATE` grants or policies on `profiles` columns other than `username`.
4. **Coins are awarded only by server-side functions** that enforce rate
   limits, the daily cap and idempotency (a claim ID per request). Never add a
   client-callable function or policy that credits coins directly.
5. **Game randomness is server-side.** The Daily Spin prize is picked in the
   database. Do not accept a prize amount from the client.
6. **New `SECURITY DEFINER` functions** must set `search_path`, check
   `auth.uid()` where relevant, and have `EXECUTE` revoked from `public` and
   `anon` unless they are meant to be public. Grant only what the caller needs.
7. **Do not weaken validation** in `secure_sync_progress` to fix a client bug.
   Fix the client instead.

### Edge Function: `security` (replaces direct `secure_sync_progress`)

The client no longer calls `secure_sync_progress` directly. All signed-in
progress saving now goes through this Edge Function:

1. The site calls `supabase.functions.invoke("security", { body: {...} })`
   instead of calling the RPC directly.
2. The function checks the request `Origin` against an allow-list
   (`https://capycoins.github.io` and the dev site), checks the user's login
   token, then calls `secure_sync_progress_for(...)`, a wrapper that only the
   service role can run, which calls `secure_sync_progress`.
3. Direct `EXECUTE` on `secure_sync_progress` is revoked from `authenticated`;
   the only client path to server-awarded coins is via this Edge Function.

`secure_sync_progress` itself is therefore **deprecated for direct client use**.
Do not call it from the browser. Legacy functions `add_cents` and
`sync_progress` remain revoked from `public`, `anon` and `authenticated` and
must not be used or re-enabled.

Order matters: keep the Edge Function path live before revoking direct access.
Revoking early stops progress saving for every player.

Limits to remember: an `Origin` check only stops browsers. Scripts can fake the
header, so the rate limits and daily cap in the database are still the real
protection.

Request body for `security` (fields renamed from the RPC parameters):

| Field | RPC parameter |
| --- | --- |
| `claim_id` | `p_claim_id` |
| `games` | `p_games` |
| `clicks` | `p_clicks` |
| `best` | `p_best` |
| `stats` | `p_stats` |
| `tz_offset` | `p_tz_offset` |

The CORS headers must allow `authorization, apikey, content-type,
x-client-info`, otherwise `supabase.functions.invoke` is blocked by browsers.

### Other Edge Functions

- `scioly-reward`: pays capycoins for Science Olympiad activity.

## Working style

- Make the smallest change that does the job and keep the existing code style.
- Test on the live site with a hard refresh (the browser cache often hides
  fixes).
- Before changing the database, list the existing tables, policies and
  functions. Prefer migrations over editing in the dashboard so changes are
  recorded.
- Do not run destructive SQL, and do not change production data, without
  explicit confirmation from the owner.
- If a change could affect `capycoins/scioly`, `capycoins/scioly.rocks` or
  `capycoins/capycoins.bot`, say so and check them before finishing.

## Changelog

- **2026-11**: site moved from `imperialcapybara/capycoins` to the
  `capycoins` GitHub organisation (`capycoins.github.io`).
- **2026-12**: Supabase tables reorganised into the schemas above.
- **2026-12**: Christmas event (loot, art, `christmas.js` / `christmas.css`,
  game updates).
- **2026-12**: server-side earnings (`secure_sync_progress`, rate buckets,
  daily cap, server-picked spin) and RLS review; Origin-check Edge Function
  rollout started.