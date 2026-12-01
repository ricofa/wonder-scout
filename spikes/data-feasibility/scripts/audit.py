#!/usr/bin/env python3
"""Read-only schema, quality and coverage audit for the FPL season files in data/raw.

Stdlib only. Writes aggregate results to out/audit.json. Never prints or writes player rows,
names, or birth dates; only counts, types, ranges and coverage rates.
Run:  python3 -I scripts/audit.py
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
RAW = HERE / "data" / "raw"
OUT = HERE / "out"
SEASONS = ["2025-26", "2026-27"]
NULL_TOKENS = {"", "nan", "NaN", "None", "null", "NULL"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DATETIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")
BOOL_TOKENS = {"True", "False", "true", "false"}
DISTINCT_CAP = 10_001


def infer_type(values: list[str]) -> str:
    non_null = [v for v in values if v not in NULL_TOKENS]
    if not non_null:
        return "empty"
    if all(v in BOOL_TOKENS for v in non_null):
        return "bool"
    if all(re.fullmatch(r"-?\d+", v) for v in non_null):
        return "int"
    if all(re.fullmatch(r"-?\d+(\.\d+)?([eE]-?\d+)?", v) for v in non_null):
        return "float"
    if all(DATE_RE.match(v) for v in non_null):
        return "date"
    if all(DATETIME_RE.match(v) for v in non_null):
        return "datetime"
    return "str"


def load(season: str, rel: str) -> tuple[list[str], list[dict[str, str]], dict]:
    path = RAW / season / rel
    raw_bytes = path.read_bytes()
    with path.open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        header = reader.fieldnames or []
        rows = list(reader)
    meta = {
        "file": f"{season}/{rel}",
        "bytes": len(raw_bytes),
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "rows": len(rows),
        "columns": len(header),
    }
    return header, rows, meta


def profile(header: list[str], rows: list[dict[str, str]]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    n = len(rows)
    for col in header:
        values = [r.get(col, "") or "" for r in rows]
        nulls = sum(1 for v in values if v in NULL_TOKENS)
        kind = infer_type(values)
        distinct = len({v for v in values if v not in NULL_TOKENS})
        entry: dict = {
            "type": kind,
            "null": nulls,
            "null_pct": round(100 * nulls / n, 2) if n else None,
            "distinct": min(distinct, DISTINCT_CAP),
        }
        if kind in {"int", "float"}:
            nums = [float(v) for v in values if v not in NULL_TOKENS]
            if nums:
                entry["min"] = min(nums)
                entry["max"] = max(nums)
                entry["zero"] = sum(1 for x in nums if x == 0)
        out[col] = entry
    return out


def numeric_parse_failures(header, rows) -> dict[str, int]:
    """Counts non-null values in columns whose dominant type is numeric but that contain stray text."""
    failures: dict[str, int] = {}
    for col in header:
        values = [r.get(col, "") or "" for r in rows]
        kind = infer_type(values)
        if kind in {"int", "float"}:
            continue
        numeric_like = sum(1 for v in values if re.fullmatch(r"-?\d+(\.\d+)?", v))
        non_null = sum(1 for v in values if v not in NULL_TOKENS)
        if non_null and 0.5 < numeric_like / non_null < 1:
            failures[col] = non_null - numeric_like
    return failures


def coverage(rows: list[dict[str, str]], col: str) -> float | None:
    """Share of rows with a non-null value, or None when the column is absent."""
    if not rows or col not in rows[0]:
        return None
    filled = sum(1 for r in rows if (r.get(col) or "") not in NULL_TOKENS)
    return round(100 * filled / len(rows), 2)


def duplicates(rows: list[dict[str, str]], keys: tuple[str, ...]) -> int:
    seen: Counter = Counter(tuple(r.get(k, "") for k in keys) for r in rows)
    return sum(c - 1 for c in seen.values() if c > 1)


def gameweek_profile(rows: list[dict[str, str]], fixtures: list[dict[str, str]]) -> dict:
    per_gw = Counter(int(r["GW"]) for r in rows if r.get("GW", "").isdigit())
    finished = sorted({int(f["event"]) for f in fixtures if f.get("finished") == "True" and f.get("event", "").isdigit()})
    all_events = sorted({int(f["event"]) for f in fixtures if f.get("event", "").isdigit()})
    xp_zero = Counter(int(r["GW"]) for r in rows if r.get("GW", "").isdigit() and r.get("xP") not in NULL_TOKENS and float(r["xP"]) == 0)
    return {
        "gw_min": min(per_gw) if per_gw else None,
        "gw_max": max(per_gw) if per_gw else None,
        "gw_count": len(per_gw),
        "rows_per_gw_min": min(per_gw.values()) if per_gw else None,
        "rows_per_gw_max": max(per_gw.values()) if per_gw else None,
        "fixture_events_total": len(all_events),
        "fixture_events_finished": len(finished),
        "last_finished_event": finished[-1] if finished else None,
        "gw_with_all_xP_zero": sorted(gw for gw, c in xp_zero.items() if c == per_gw.get(gw, -1)),
    }


def merged_duplicate_split(rows: list[dict[str, str]]) -> dict:
    groups: dict[tuple, list[dict[str, str]]] = {}
    for r in rows:
        groups.setdefault((r.get("element"), r.get("GW")), []).append(r)
    dup = [g for g in groups.values() if len(g) > 1]
    exact = sum(1 for g in dup if len({tuple(sorted(x.items())) for x in g}) == 1)
    distinct_fixture = sum(1 for g in dup if len({x.get("fixture") for x in g}) == len(g))
    return {
        "duplicate_groups": len(dup),
        "exact_duplicate_groups": exact,
        "double_gameweek_groups_distinct_fixtures": distinct_fixture,
        "unexplained_groups": len(dup) - exact - distinct_fixture,
        "max_rows_per_player_gw": max((len(g) for g in dup), default=1),
    }


def position_profile(rows: list[dict[str, str]], col: str) -> dict[str, int]:
    return dict(Counter(r.get(col, "") or "<null>" for r in rows))


def cross_season(prev: list[dict[str, str]], curr: list[dict[str, str]]) -> dict:
    by_code_prev: dict[str, list[dict[str, str]]] = {}
    for r in prev:
        by_code_prev.setdefault(r.get("code", ""), []).append(r)
    by_code_curr: dict[str, list[dict[str, str]]] = {}
    for r in curr:
        by_code_curr.setdefault(r.get("code", ""), []).append(r)
    prev_codes = {c for c in by_code_prev if c not in NULL_TOKENS}
    curr_codes = {c for c in by_code_curr if c not in NULL_TOKENS}
    both = prev_codes & curr_codes
    dob_same = dob_diff = dob_missing = 0
    pos_same = pos_diff = 0
    for code in both:
        a, b = by_code_prev[code][0], by_code_curr[code][0]
        da, db = a.get("birth_date", ""), b.get("birth_date", "")
        if da in NULL_TOKENS or db in NULL_TOKENS:
            dob_missing += 1
        elif da == db:
            dob_same += 1
        else:
            dob_diff += 1
        if a.get("element_type") == b.get("element_type"):
            pos_same += 1
        else:
            pos_diff += 1
    by_id_prev = {r.get("id"): r for r in prev}
    prev_ids = {r.get("id") for r in prev}
    curr_ids = {r.get("id") for r in curr}
    return {
        "prev_players": len(prev),
        "curr_players": len(curr),
        "prev_distinct_code": len(prev_codes),
        "curr_distinct_code": len(curr_codes),
        "code_matched": len(both),
        "prev_not_in_curr_by_code": len(prev_codes - curr_codes),
        "curr_new_by_code": len(curr_codes - prev_codes),
        "matched_birth_date_same": dob_same,
        "matched_birth_date_differs": dob_diff,
        "matched_birth_date_missing": dob_missing,
        "matched_position_same": pos_same,
        "matched_position_differs": pos_diff,
        "element_id_overlap": len(prev_ids & curr_ids),
        "element_id_reused_for_different_code": sum(
            1 for r in curr if r.get("id") in by_id_prev and by_id_prev[r["id"]].get("code") != r.get("code")
        ),
        "code_matched_name_differs": sum(
            1 for code in both
            if (by_code_prev[code][0].get("first_name"), by_code_prev[code][0].get("second_name"))
            != (by_code_curr[code][0].get("first_name"), by_code_curr[code][0].get("second_name"))
        ),
        "code_matched_name_differs_dob_equal": sum(
            1 for code in both
            if (by_code_prev[code][0].get("first_name"), by_code_prev[code][0].get("second_name"))
            != (by_code_curr[code][0].get("first_name"), by_code_curr[code][0].get("second_name"))
            and by_code_prev[code][0].get("birth_date") not in NULL_TOKENS
            and by_code_prev[code][0].get("birth_date") == by_code_curr[code][0].get("birth_date")
        ),
        "note": "element id is season-scoped in these files; code is used as the cross-season key",
    }


def age_range(rows: list[dict[str, str]], reference: date) -> dict | None:
    ages = []
    for r in rows:
        dob = r.get("birth_date", "")
        if DATE_RE.match(dob or ""):
            y, m, d = map(int, dob.split("-"))
            try:
                born = date(y, m, d)
            except ValueError:
                continue
            ages.append(reference.year - born.year - ((reference.month, reference.day) < (born.month, born.day)))
    if not ages:
        return None
    return {"reference_date": reference.isoformat(), "min": min(ages), "max": max(ages), "n": len(ages)}


def metric_matrix(players: dict[str, list[dict]], merged: dict[str, list[dict]]) -> dict:
    """Coverage of each scouting metric per season. Status is derived from data, not assumed."""
    spec = [
        ("Age / DOB", "players_raw", "birth_date", "DOB non-null share on players_raw"),
        ("Player identity", "players_raw", "code", "persistent code used for cross-season matching"),
        ("Position (GK/DEF/MID/FWD)", "players_raw", "element_type", "codes 1-4 per dictionary; 5 (AM) only in older seasons"),
        ("Position (text)", "merged_gw", "position", "text position on each gameweek row"),
        ("Minutes played", "merged_gw", "minutes", "per gameweek"),
        ("Goals", "merged_gw", "goals_scored", "per gameweek"),
        ("Assists", "merged_gw", "assists", "per gameweek"),
        ("Expected goals (xG)", "merged_gw", "expected_goals", "per gameweek"),
        ("Expected assists (xA)", "merged_gw", "expected_assists", "per gameweek"),
        ("Expected goal involvements", "merged_gw", "expected_goal_involvements", "per gameweek"),
        ("Expected points (xP)", "merged_gw", "xP", "dictionary warns of post-match lookahead"),
        ("ICT (influence/creativity/threat)", "merged_gw", "ict_index", "FPL-proprietary composite"),
        ("Tackles", "merged_gw", "tackles", "defensive stat"),
        ("Recoveries", "merged_gw", "recoveries", "defensive stat"),
        ("Clearances/blocks/interceptions", "merged_gw", "clearances_blocks_interceptions", "defensive stat"),
        ("Defensive contribution", "merged_gw", "defensive_contribution", "dictionary type says str; check values"),
        ("Passes (total / completed)", "merged_gw", "passes", "no pass-count column expected"),
        ("Progressive passes / carries", "merged_gw", "progressive_passes", "no column expected"),
        ("Shots / shots in box", "merged_gw", "shots", "no shot-count column expected"),
        ("Dribbles / take-ons", "merged_gw", "dribbles", "no column expected"),
        ("Key passes", "merged_gw", "key_passes", "no column expected"),
    ]
    matrix = []
    for label, source, col, note in spec:
        row = {"metric": label, "source": source, "column": col, "note": note}
        for season in SEASONS:
            rows = (players if source == "players_raw" else merged)[season]
            row[season] = coverage(rows, col)
        for season in SEASONS:
            rows = (players if source == "players_raw" else merged)[season]
            row[f"{season}_nonzero_pct"] = nonzero_share(rows, col)
            row[f"{season}_status"] = derive_status(row[season])
        matrix.append(row)
    return {"columns_checked": len(spec), "rows": matrix}


def nonzero_share(rows: list[dict[str, str]], col: str) -> float | None:
    vals = [r.get(col) for r in rows if col in r and (r.get(col) or "") not in NULL_TOKENS]
    if not vals:
        return None
    nonzero = sum(1 for v in vals if v not in BOOL_TOKENS and float(v) != 0.0) if all(
        v in BOOL_TOKENS or re.fullmatch(r"-?\d+(\.\d+)?([eE]-?\d+)?", v) for v in vals) else None
    if nonzero is None:
        return None
    return round(100 * nonzero / len(vals), 2)


def derive_status(pct: float | None) -> str:
    """Rule: column absent -> MISSING; >=95% filled -> AVAILABLE; 0% -> MISSING; otherwise PARTIAL.
    Semantic caveats (lookahead, undocumented definitions) are applied in the report, not here."""
    if pct is None or pct == 0:
        return "MISSING"
    return "AVAILABLE" if pct >= 95 else "PARTIAL"


def main() -> int:
    OUT.mkdir(exist_ok=True)
    result: dict = {"files": {}, "schemas": {}, "quality": {}, "gameweeks": {}, "positions": {}, "cross_season": {}}
    players: dict[str, list[dict]] = {}
    merged: dict[str, list[dict]] = {}
    fixtures: dict[str, list[dict]] = {}
    for season in SEASONS:
        for rel in ["players_raw.csv", "cleaned_players.csv", "teams.csv", "fixtures.csv", "player_idlist.csv", "gws/merged_gw.csv"]:
            header, rows, meta = load(season, rel)
            key = f"{season}/{rel}"
            result["files"][key] = meta
            result["schemas"][key] = {"header": header, "profile": profile(header, rows)}
            result["quality"][key] = {"numeric_text_failures": numeric_parse_failures(header, rows)}
            if rel == "players_raw.csv":
                players[season] = rows
                result["quality"][key]["duplicate_id"] = duplicates(rows, ("id",))
                result["quality"][key]["duplicate_code"] = duplicates(rows, ("code",))
                result["quality"][key]["birth_date_coverage_pct"] = coverage(rows, "birth_date")
                result["quality"][key]["birth_date_age_range"] = age_range(rows, date(2026, 8, 1))
                result["positions"][f"{season}/element_type"] = position_profile(rows, "element_type")
            if rel == "cleaned_players.csv":
                result["quality"][key]["duplicate_name_pairs"] = duplicates(rows, ("first_name", "second_name"))
            if rel == "fixtures.csv":
                fixtures[season] = rows
                result["quality"][key]["duplicate_fixture_id"] = duplicates(rows, ("id",))
            if rel == "gws/merged_gw.csv":
                merged[season] = rows
                result["quality"][key]["duplicate_element_gw"] = duplicates(rows, ("element", "GW"))
                result["quality"][key]["duplicate_split"] = merged_duplicate_split(rows)
                result["quality"][key]["minutes_over_120"] = sum(1 for r in rows if r.get("minutes") not in NULL_TOKENS and float(r["minutes"]) > 120)
                result["quality"][key]["minutes_negative"] = sum(1 for r in rows if r.get("minutes") not in NULL_TOKENS and float(r["minutes"]) < 0)
                result["quality"][key]["goals_with_zero_minutes"] = sum(1 for r in rows if r.get("minutes") == "0" and r.get("goals_scored") not in NULL_TOKENS and int(r["goals_scored"]) > 0)
                result["positions"][f"{season}/merged_gw.position"] = position_profile(rows, "position")
                result["gameweeks"][season] = gameweek_profile(rows, fixtures.get(season, []))
                result["quality"][key]["modified_values"] = dict(Counter(r.get("modified", "") for r in rows))
    # Fixtures for gameweek profile: loaded above before merged in loop order; recompute for safety.
    for season in SEASONS:
        result["gameweeks"][season] = gameweek_profile(merged[season], fixtures[season])
    result["cross_season"]["players_raw"] = cross_season(players["2025-26"], players["2026-27"])
    result["metric_matrix"] = metric_matrix(players, merged)
    result["schema_diff"] = {
        "players_raw_only_in_2025-26": sorted(set(result["schemas"]["2025-26/players_raw.csv"]["header"]) - set(result["schemas"]["2026-27/players_raw.csv"]["header"])),
        "players_raw_only_in_2026-27": sorted(set(result["schemas"]["2026-27/players_raw.csv"]["header"]) - set(result["schemas"]["2025-26/players_raw.csv"]["header"])),
        "merged_gw_identical_header": result["schemas"]["2025-26/gws/merged_gw.csv"]["header"] == result["schemas"]["2026-27/gws/merged_gw.csv"]["header"],
        "cleaned_players_identical_header": result["schemas"]["2025-26/cleaned_players.csv"]["header"] == result["schemas"]["2026-27/cleaned_players.csv"]["header"],
    }
    (OUT / "audit.json").write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"wrote {OUT / 'audit.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
