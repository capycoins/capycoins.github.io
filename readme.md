# capycoins
### capycoins is a website where you play various minigames to earn currency called capycoins!
Minigames:
* Capybara Clicker
* Capybara Catch
* Capybara Dash
* Capybara Fisher
* Capybara Stack
* Daily Spin
* Whack-A-Capy

### 🎄 Christmas event (Dec 1 – Jan 6)
Snow falls across the whole site and Capybara Fisher drops limited-time Xmas loot (candy canes, ornaments, Santa hats, golden stars…). One switch controls it all: `christmas.js` + `christmas.css`, included in every page's `<head>`. Test it any time of year with `?xmas=on` (reset with `?xmas=reset`), and end it by changing `END` in `christmas.js` or removing its `<script>` tags. Loot caught during the event stays in your fishing bag afterwards.

### saving progress
Signing in saves the whole player profile to Supabase: balance, per-day earnings (the Dashboard's 7-day chart), per-game earnings, clicks, best clicks per second, best scores, Whack-A-Capy stats, the fishing bag and the daily spin. Other devices load it back automatically.

Database setup: run `security_hardening.sql` in the Supabase SQL editor **before** deploying `account.js`. It makes the database authoritative, enables strict row-level security, rate-limits awards, records an audit trail and disables the old arbitrary-increment functions. Re-run it after pulling this update: it now buckets the 7-day chart by the player's local date and accumulates the Whack-A-Capy and Fisher counters instead of overwriting them. The script is safe to run again.

### security
The browser and `localStorage` are untrusted. Signed-in balances may only change through `secure_sync_progress`; direct profile balance updates and the legacy `add_cents`/`sync_progress` functions are unavailable to browser roles. Claims use persistent UUIDs so retries cannot pay twice, per-game token buckets limit automation damage, and accounts have a 500-capcoin daily ceiling. See `SECURITY.md` before changing rewards or database policies.

### issues
If you find any issues please report them here in GitHub! Or, contact me in Discord (username is imperialcapybara). Make sure to tell me that you are reporting an issue in the text of the DM request
