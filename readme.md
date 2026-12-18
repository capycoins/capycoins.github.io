# Capycoins

A collection of small capybara browser games where you earn **capycoins**.
Hosted on GitHub Pages at <https://capycoins.github.io/>.

## Games

| Game | File |
| --- | --- |
| Capybara Clicker | `games/capybara_clicker.html` |
| Capybara Fisher | `games/capybara_fisher.html` |
| Capybara Catch | `games/capybara_catch.html` |
| Capybara Stack | `games/capybara_stack.html` |
| Capybara Dash | `games/capybara_dash.html` |
| Whack-A-Capy | `games/whack_a_capy.html` |
| Daily Spin | on the main site (one spin per day, UTC) |

Accounts are shared across the whole Capycoins family of sites (login, balance and leaderboard).

## Related projects

| Project | Repo |
| --- | --- |
| Capybara Science Olympiad (practice site that earns capycoins) | `capycoins/scioly` |
| Science Olympiad Rocks and Minerals | `capycoins/scioly.rocks` |
| Discord bot | `capycoins/capycoins.bot` |

## Repo layout

```
capycoins.github.io/
├── index.html        # landing page
├── play.html         # game hub
├── christmas.js      # seasonal switch for the Christmas event
├── christmas.css     # seasonal styles (applied under .xmas)
├── games/            # one HTML file per game
└── images/           # every image, as individual .png files
```

## Recent changes

### Repo moved to the GitHub organisation

The site now lives in `github.com/capycoins/capycoins.github.io` and is served
from the root of `capycoins.github.io`. It was previously
`imperialcapybara/capycoins`.

### Christmas event (December 2026)

A temporary seasonal update.

- **Capybara Fisher:** new Christmas loot (about 21% of catches while the event
  is on) and a Christmas section in the loot guide. Christmas items can still
  be sold after the event ends.
- **Other games:** Christmas versions of Capybara Catch, Whack-A-Capy, Capybara
  Stack and Capybara Dash (wintery backgrounds), and a Santa-hat capybara in
  Capybara Clicker.
- **Site:** snowfall, a Santa hat on the logo and Christmas lights.
- **Images:** new art is saved as `images/Xmas/Xmas_<Name>.png`.

`christmas.js` turns the event on automatically from **1 December to 6
January**. It adds an `xmas` class to `<html>` and exposes `window.CapyXmas.on`.
You can override it with a URL parameter:

| URL | Effect |
| --- | --- |
| `?xmas=on` | force the event on |
| `?xmas=off` | force the event off |
| `?xmas=reset` | go back to the automatic dates |

If you do not see Christmas content after an update, do a hard refresh (the
browser cache is the usual cause).

### Backend reorganised into schemas

The Supabase project keeps one shared login but separates each part of the
system into its own Postgres schema:

| Schema | Used by |
| --- | --- |
| `public` | main website (profiles, earnings, spins, leaderboard) |
| `discord` | Discord bot |
| `scioly` | Science Olympiad practice site |
| `scioly_rocks` | Rocks and Minerals practice site |

### Server-side earnings and anti-cheat

Coins are never trusted from the browser.

- All earnings are validated on the server, with per-game rate limits and a
  daily cap per account.
- The Daily Spin prize is chosen by the server, once per UTC day.
- Row Level Security is on for every table, and players cannot edit their
  own balance.
- Saving progress is being moved behind an Edge Function that only accepts
  requests from the official site.

## Using this code

The source is published so you can see how the site works. It is **not**
licensed for reuse, and hosting a copy under another domain is not permitted.
See `LICENSE`.