#!/usr/bin/env python3
"""Build site/data.json for the bowl pick'em dashboard.

1. Reads the picks Google Sheet (must be shared "Anyone with the link: Viewer")
   and appends any extra games from config/extra_picks.csv.
2. Reads the ESPN college-football postseason scoreboard.
3. Matches every sheet column to an ESPN game, grades each pick against the
   spread locked in the sheet, and writes a sanitized JSON file for the page.

Only player names and picks are published: emails and form timestamps are
dropped here and never written anywhere.

Standard library only, so the GitHub Action needs no `pip install`.
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SHEET_ID = os.environ.get("SHEET_ID", "1d24KhbfMEz0WQh384ns7vsPT1Zwd8V3txNqOi0sVfFE")
SHEET_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv"
ESPN_URL = (
    "https://site.api.espn.com/apis/site/v2/sports/football/college-football/"
    "scoreboard?seasontype=3&week=1&groups=80&limit=500"
)
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data.json"
OVERRIDES = ROOT / "config" / "overrides.json"
EXTRA_PICKS = ROOT / "config" / "extra_picks.csv"
UPCOMING = ROOT / "config" / "upcoming_games.json"
SEASON_TZ = ZoneInfo("America/New_York")

HEADER_RE = re.compile(r"^(?P<a>.+?) vs\. (?P<b>.+?), (?P<date>\d{1,2}/\d{1,2}), Points: (?P<pts>.+)$")
RANK_RE = re.compile(r"\s*\((\d+)\)\s*$")

# Sheet spelling -> ESPN `location`, for names a generic rule can't fix.
ALIASES = {
    "la tech": "louisiana tech",
    "appalachian state": "app state",
    "connecticut": "uconn",
    "miami fl": "miami",
    "miami (fl)": "miami",
    "mississippi": "ole miss",
}

# ESPN's dark-background logo for these teams is plain white, so use the
# standard full-color logo instead. Keyed by ESPN team id.
COLOR_LOGO_IDS = {"251", "254"}  # Texas, Utah


def fetch(url: str, attempts: int = 4) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "bowl-pickem-dashboard/1.0"})
    for i in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError) as err:
            if i == attempts - 1:
                raise RuntimeError(f"{url} failed after {attempts} attempts: {err}") from err
            time.sleep(5 * 2**i)
    raise AssertionError("unreachable")


def norm(name: str) -> str:
    n = RANK_RE.sub("", name).strip().lower()
    n = re.sub(r"\bst\.?$", "state", n)
    n = re.sub(r"\s+", " ", n)
    return ALIASES.get(n, n)


def split_rank(name: str) -> tuple[str, int | None]:
    m = RANK_RE.search(name)
    return (RANK_RE.sub("", name).strip(), int(m.group(1)) if m else None)


def tidy_player(name: str) -> str:
    words = name.split()
    return " ".join(w[:1].upper() + w[1:] if w.islower() else w for w in words)


def parse_pick(cell: str) -> tuple[str, float] | None:
    cell = cell.strip()
    if not cell:
        return None
    team, _, spread = cell.rpartition(",")
    return team.strip(), float(spread.strip())


def matchup(header: str) -> frozenset | None:
    m = HEADER_RE.match(header.strip())
    return frozenset((norm(m.group("a")), norm(m.group("b")))) if m else None


def add_extra_picks(rows: list[list[str]], extra_raw: str) -> list[list[str]]:
    """Append the games in extra_picks.csv to the sheet's rows, joined on player name.

    A game the sheet already has picks for is skipped, so the sheet always wins.
    """
    header, body = rows[0], rows[1:]
    extra = list(csv.reader(io.StringIO(extra_raw)))
    if not extra:
        return rows
    in_sheet = {matchup(h) for i, h in enumerate(header) if any(i < len(r) and r[i].strip() for r in body)}
    cols = [i for i, h in enumerate(extra[0]) if matchup(h) and matchup(h) not in in_sheet]
    by_name = {tidy_player(r[0]).lower(): r for r in extra[1:] if r and r[0].strip()}
    name_idx = next(i for i, h in enumerate(header) if h.strip().lower() == "name")

    out = [header + [extra[0][i] for i in cols]]
    found = set()
    for r in body:
        key = tidy_player(r[name_idx]).lower() if name_idx < len(r) else ""
        picks = by_name.get(key, [])
        found.add(key)
        padded = r + [""] * (len(header) - len(r))
        out.append(padded + [picks[i] if i < len(picks) else "" for i in cols])
    missing = sorted(set(by_name) - found)
    if missing:
        print("WARNING: extra_picks.csv names not in the sheet:", *missing, sep="\n  ", file=sys.stderr)
    return out


def load_sheet(raw: str, extra_raw: str = ""):
    rows = add_extra_picks(list(csv.reader(io.StringIO(raw))), extra_raw)
    header, body = rows[0], rows[1:]
    name_idx = next(i for i, h in enumerate(header) if h.strip().lower() == "name")

    games = []
    for idx, h in enumerate(header):
        m = HEADER_RE.match(h.strip())
        if not m:
            continue
        picks = [parse_pick(r[idx]) for r in body if idx < len(r)]
        if not any(picks):
            continue  # no one picked it (e.g. Army-Navy placeholder)
        pts = m.group("pts").strip()
        games.append({
            "col": idx,
            "header": h.strip(),
            "sheet_teams": [m.group("a"), m.group("b")],
            "sheet_date": m.group("date"),
            "points": int(pts) if pts.isdigit() else 0,
        })

    players = []
    seen = set()
    for r in body:
        name = tidy_player(r[name_idx].strip()) if name_idx < len(r) else ""
        if not name:
            continue
        if name.lower() in seen:  # duplicate form submission: keep the latest row
            players = [p for p in players if p["name"].lower() != name.lower()]
        seen.add(name.lower())
        players.append({"name": name, "row": r})
    return games, players


def espn_index(events):
    by_pair = {}
    for e in events:
        comp = e["competitions"][0]
        key = frozenset(norm(t["team"]["location"]) for t in comp["competitors"])
        by_pair.setdefault(key, []).append(e)
    return by_pair


def team_payload(t, sheet_name):
    team = t["team"]
    clean, rank = split_rank(sheet_name)
    tid = team.get("id")
    if tid and tid.startswith("-"):  # ESPN's "TBD" stand-in for an undecided team
        tid = None
    score = t.get("score")
    logo = team.get("logo") or (f"https://a.espncdn.com/i/teamlogos/ncaa/500/{tid}.png" if tid else None)
    logo_dark = f"https://a.espncdn.com/i/teamlogos/ncaa/500-dark/{tid}.png" if tid else None
    return {
        "name": clean,
        "rank": rank,
        "espn_id": tid,
        "abbr": team.get("abbreviation"),
        "full": team.get("displayName"),
        "color": "#" + team["color"] if team.get("color") else None,
        "logo": logo,
        "logo_dark": logo if tid in COLOR_LOGO_IDS else logo_dark,
        "score": int(score) if score not in (None, "") else None,
        "home": t.get("homeAway") == "home",
    }


def event_info(event) -> dict:
    comp = event["competitions"][0]
    notes = comp.get("notes") or []
    return {
        "id": event["id"],
        "bowl": notes[0].get("headline", "") if notes else event.get("name", ""),
        "date": event["date"],
        "venue": (comp.get("venue") or {}).get("fullName"),
        "state": game_state(event),
        "detail": event["status"]["type"].get("shortDetail", ""),
    }


def upcoming_games(config: dict, by_id: dict, picked_ids: set) -> list[dict]:
    """Games worth points that nobody has picked yet, keyed by ESPN event id.

    Teams come from ESPN, so "TBD" fills in by itself. Once a game has picks
    (in the sheet or extra_picks.csv), that entry replaces this one.
    """
    games = []
    for event_id, cfg in config.items():
        if event_id in picked_ids:
            continue
        event = by_id.get(event_id)
        if event is None:
            print(f"WARNING: upcoming_games.json: no ESPN event {event_id} ({cfg.get('game')})", file=sys.stderr)
            continue
        teams = [team_payload(t, t["team"]["location"]) for t in event["competitions"][0]["competitors"]]
        games.append({
            **event_info(event),
            "bowl": cfg["game"],
            "points": cfg["points"],
            "teams": teams,
            "line": None,
            "awaiting_picks": True,
        })
    return games


def game_state(e) -> str:
    st = e["status"]["type"]
    name = st.get("name", "")
    if name in ("STATUS_CANCELED", "STATUS_POSTPONED", "STATUS_FORFEIT"):
        return "void"
    return {"pre": "pre", "in": "in", "post": "post"}.get(st.get("state"), "pre")


def season_status(games, now: datetime) -> tuple[bool, str | None]:
    """The season is over once every game is final (or canceled) and the
    calendar day (Eastern time) of the last game has ended."""
    if not games:
        return False, None
    last = max(datetime.fromisoformat(g["date"].replace("Z", "+00:00")) for g in games)
    last_day = last.astimezone(SEASON_TZ).date()
    end_of_day = datetime.combine(last_day + timedelta(days=1), datetime.min.time(), SEASON_TZ)
    all_done = all(g["state"] in ("post", "void") for g in games)
    return all_done and now >= end_of_day, end_of_day.isoformat()


def grade(margin: float) -> str:
    return "win" if margin > 0 else "loss" if margin < 0 else "push"


def main() -> int:
    sheet_raw = fetch(SHEET_URL).decode("utf-8")
    if sheet_raw.lstrip().startswith("<"):
        raise RuntimeError("Google returned HTML, not CSV: is the sheet still shared 'Anyone with the link'?")
    espn = json.loads(fetch(ESPN_URL))
    overrides = json.loads(OVERRIDES.read_text()) if OVERRIDES.exists() else {}

    extra_raw = EXTRA_PICKS.read_text(encoding="utf-8") if EXTRA_PICKS.exists() else ""
    sheet_games, sheet_players = load_sheet(sheet_raw, extra_raw)
    events = espn.get("events", [])
    by_pair = espn_index(events)
    by_id = {e["id"]: e for e in events}

    games, unmatched = [], []
    for g in sheet_games:
        event = None
        if g["header"] in overrides:
            event = by_id.get(str(overrides[g["header"]]))
        if event is None:
            cands = by_pair.get(frozenset(norm(n) for n in g["sheet_teams"]), [])
            event = cands[0] if cands else None
        if event is None:
            unmatched.append(g["header"])
            continue

        comp = event["competitions"][0]
        by_norm = {norm(t["team"]["location"]): t for t in comp["competitors"]}
        teams = [team_payload(by_norm[norm(n)], n) for n in g["sheet_teams"]]

        # The line every player saw comes from the sheet itself.
        line = None
        for p in sheet_players:
            pick = parse_pick(p["row"][g["col"]]) if g["col"] < len(p["row"]) else None
            if pick:
                team_name, spread = pick
                fav = team_name if spread < 0 else next(n for n in g["sheet_teams"] if norm(n) != norm(team_name))
                line = {"favorite": split_rank(fav)[0], "spread": -abs(spread)}
                break

        g.update({
            **event_info(event),
            "teams": teams,
            "line": line,
        })
        # Which side covered. Final games only: live games show a score but are never graded.
        if g["state"] == "post" and all(t["score"] is not None for t in teams):
            fav = next(t for t in teams if t["name"] == line["favorite"]) if line else teams[0]
            dog = next(t for t in teams if t is not fav)
            m = fav["score"] + (line["spread"] if line else 0) - dog["score"]
            g["cover"] = "push" if m == 0 else (fav["name"] if m > 0 else dog["name"])
        games.append(g)

    if unmatched:
        print("WARNING: no ESPN game found for:", *unmatched, sep="\n  ", file=sys.stderr)
        print("Add them to config/overrides.json as {\"<sheet header>\": <espn event id>}", file=sys.stderr)

    upcoming = json.loads(UPCOMING.read_text()) if UPCOMING.exists() else {}
    games += upcoming_games(upcoming, by_id, {g["id"] for g in games})
    games.sort(key=lambda g: g["date"])

    players = []
    for p in sheet_players:
        rec = {"win": 0, "loss": 0, "push": 0}
        points, remaining, picks = 0, 0, {}
        for g in games:
            if g.get("awaiting_picks"):
                # Still up for grabs, so it counts toward everyone's maximum until it's played.
                is_open = g["state"] == "pre"
                picks[g["id"]] = {"result": "open" if is_open else "none"}
                remaining += g["points"] if is_open else 0
                continue
            cell = p["row"][g["col"]] if g["col"] < len(p["row"]) else ""
            pick = parse_pick(cell)
            if not pick:
                picks[g["id"]] = {"result": "none"}
                continue
            team_name, spread = pick
            mine = next(t for t in g["teams"] if norm(t["name"]) == norm(team_name))
            theirs = next(t for t in g["teams"] if t is not mine)
            entry = {"team": mine["name"], "spread": spread}
            if g["state"] == "void":
                entry["result"] = "void"
            elif g["state"] != "post" or mine["score"] is None:
                entry["result"] = "pending"
                remaining += g["points"]
            else:
                r = grade(mine["score"] + spread - theirs["score"])
                entry["result"] = r
                rec[r] += 1
                if r == "win":
                    points += g["points"]
            picks[g["id"]] = entry
        decided = rec["win"] + rec["loss"]
        players.append({
            "name": p["name"],
            "points": points,
            "record": rec,
            "pct": round(rec["win"] / decided, 3) if decided else None,
            "max_points": points + remaining,
            "picks": picks,
        })

    players.sort(key=lambda p: (-p["points"], -p["record"]["win"], p["name"].lower()))
    rank = 0
    for i, p in enumerate(players):
        if i == 0 or p["points"] != players[i - 1]["points"]:
            rank = i + 1
        p["rank"] = rank
    for p in players:
        p["tied"] = sum(1 for q in players if q["rank"] == p["rank"]) > 1

    for g in games:
        for k in ("col", "header", "sheet_teams"):
            g.pop(k, None)

    now = datetime.now(timezone.utc)
    season_over, refresh_until = season_status(games, now)
    out = {
        "title": "Bowl Season Pick'em 2026–27",
        "generated_at": now.isoformat(timespec="seconds"),
        "season_over": season_over,
        "refresh_until": refresh_until,
        "total_points": sum(g["points"] for g in games),
        "games": games,
        "players": players,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, ensure_ascii=False))
    done = sum(1 for g in games if g["state"] == "post")
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(players)} players, {len(games)} games ({done} final)")
    print(f"Season over: {season_over} (auto-refresh runs until all games are final and {refresh_until} has passed)")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
            fh.write(f"season_over={'true' if season_over else 'false'}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
