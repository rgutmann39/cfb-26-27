# 🏈 Bowl Pick'em 2026–27

A static GitHub Pages dashboard for our college football bowl pick'em: a leaderboard and a
pick-by-pick heat map, graded against the spread automatically as games go final.

## How it works

```
Google Form → Google Sheet ─┐
                            ├─ scripts/build_data.py ─→ site/data.json ─→ GitHub Pages
ESPN scoreboard API ────────┘        (GitHub Action, every 10 min until the last game's day ends)
```

1. **Picks** come straight from the Google Sheet (read via its public CSV export), so edits to
   the sheet show up on the next run. The sheet must stay shared as *Anyone with the link → Viewer*.
   Games added outside the form live in `config/extra_picks.csv`, in the same column format, and are
   joined to the sheet by player name. If the sheet has picks for the same matchup, the sheet wins.
2. **Scores** come from ESPN's public college-football scoreboard (postseason).
3. Each pick is graded with the spread **locked in the sheet**, not ESPN's moving line:
   `picked team score + spread − opponent score` > 0 is a win, < 0 a loss, = 0 a push.
4. A win earns that game's point value (the `Points: N` in the sheet's column header).
   Losses and pushes earn 0.
5. Only player names and picks are published. Emails and timestamps are dropped by the script.

## The page

- **Scoreboard strip:** games final, live games, points decided, leader, next kickoff.
- **Leaderboard:** rank (ties shown as T‑n), points, maximum still possible, W–L–P record, win %.
- **Pick grid:** one row per game (chronological), one column per player (in leaderboard order).
  Each cell shows the logo of the team picked, tinted **green ✓** (covered), **red ✗** (didn't),
  **grey P** (push), dashed outline while **live**, and neutral while upcoming. Hover or tab to a
  cell for details.

## One-time setup

1. **Make the repo public:** Settings → General → Danger Zone → Change visibility.
   (GitHub Pages on a free account requires a public repo.)
2. **Turn on Pages:** Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Run the workflow once: Actions → *Grade picks & deploy site* → **Run workflow**.
   The site will be at `https://<your-username>.github.io/cfb-26-27/`.

## Maintenance

| Situation | What to do |
|---|---|
| Force a refresh now | Actions → *Grade picks & deploy site* → Run workflow |
| New games added to the form (e.g. CFP quarterfinals) | Nothing: new columns are picked up and matched to ESPN automatically |
| Add games without the form | Add a column to `config/extra_picks.csv` (`Team A vs. Team B, M/D, Points: N`, cells like `Utah, +1.0`); names must match the sheet |
| List a game before its teams or picks are known | Add `"<espn event id>": {"game": "<short name>", "points": N}` to `config/upcoming_games.json`. Teams fill in from ESPN, and the entry is replaced automatically once the game has picks (sheet or `extra_picks.csv`; the points then come from that column's header) |
| A game shows a warning "no ESPN game found" in the Action log | Add `"<exact sheet column header>": <espn event id>` to `config/overrides.json` |
| Change the sheet | Set the `SHEET_ID` env var in the workflow (defaults to the current sheet) |
| Refreshing stopped after the season | By design: once every game is final and the last game's day (Eastern) has ended, the workflow disables itself after one last deploy |
| Games added after refreshing stopped | Actions → *Grade picks & deploy site* → **Enable workflow**, then Run workflow |
| Scheduled runs never start | GitHub only registers a schedule when the workflow file is pushed to the **default** branch. Make sure `main` is the default branch, then push any change to the workflow file |

## Run locally

```bash
python3 scripts/build_data.py           # writes site/data.json (stdlib only, no installs)
python3 -m http.server -d site 8000     # open http://localhost:8000
```
