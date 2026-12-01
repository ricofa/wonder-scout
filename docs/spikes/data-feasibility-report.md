# Data Feasibility Report (Prompt 07): Dataset Discovery and Schema Audit

**Status:** CONDITIONAL
**Scope:** Premier League FPL datasets for 2025-26 (completed) and 2026-27 (ongoing). Discovery, schema audit, preliminary metric coverage, licensing review. No ingestion, no PostgreSQL/Drizzle, no tactical fit scores, no Scouting Engine, no RAG.
**Reproduce:** `bash spikes/data-feasibility/scripts/fetch.sh` then `python3 -I spikes/data-feasibility/scripts/audit.py`. Aggregate results: `spikes/data-feasibility/out/audit.json`. Raw files and manifest: `spikes/data-feasibility/data/raw/` (gitignored, not committed).
**Reference date for derived values:** 2026-11-25.

---

## 1. Dataset inventory

Source: `github.com/vaastav/Fantasy-Premier-League`, branch `master`, folders `data/2025-26/` and `data/2026-27/`. Read-only HTTPS downloads from `raw.githubusercontent.com`.

| File | 2025-26 rows × cols (bytes) | 2026-27 rows × cols (bytes) | Notes |
|---|---|---|---|
| `players_raw.csv` | 841 × 105 (380,363) | 672 × 109 (438,737) | Full player attributes incl. `birth_date`, `code` |
| `cleaned_players.csv` | 841 × 20 (64,099) | 672 × 20 (49,474) | Season totals |
| `gws/merged_gw.csv` | 29,757 × 46 (5,445,456) | 6,562 × 46 (1,194,952) | Per-gameweek rows. 2025-26 = GW1–38; 2026-27 = GW1–10 |
| `fixtures.csv` | 380 × 17 (1,014,129) | 380 × 17 (292,765) | 380 finished / 100 finished |
| `teams.csv` | 20 × 22 (1,744) | 20 × 22 (1,378) | |
| `player_idlist.csv` | 841 × 3 (17,797) | 672 × 3 (13,995) | |
| `gws/gwN.csv`, `gws/xPN.csv` | 38 GW files + xP | 10 GW files + xP | Not audited individually; `merged_gw.csv` is the union |

**Not present in either target season folder:** Understat files (`understat/` is described in the data dictionary but is not in `2025-26/` or `2026-27/`). Per-player per-match Understat data is therefore unavailable for these seasons from this source.

### Freshness and update evidence

| Item | 2025-26 | 2026-27 |
|---|---|---|
| Gameweeks finished (fixtures `finished=True`) | 38 / 38 | 10 / 38 |
| Last finished kickoff | 2026-05-24 | 2026-11-08 |
| Latest file commit (GitHub `commits?path=`) | 2026-06-17T12:07:17Z (`players_raw`, `cleaned_players`), 2026-06-17T12:19:44Z (`merged_gw`), 2026-06-17T12:07:17Z (`fixtures`) (see note on the manifest) | 2026-11-24T19:03:03Z (all files) |
| Commits touching `data/2026-27/` (latest 100 listed) | — | 5, between 2026-08-04 and 2026-11-24 |
| GW11 fixtures (kickoff 2026-11-21 onward) | — | 10 fixtures, all still `finished=False` |

- **2025-26 is a complete, frozen snapshot.** It has not changed since mid-June 2026.
- **2026-27 is behind.** As of 2026-11-25, GW11 kickoffs have passed (first at 2026-11-21) but none of its 10 fixtures are marked finished, and GW11 rows are absent from `merged_gw.csv`. The snapshot lags at least one gameweek.
- **Update frequency is irregular.** The README states that weekly updates stopped after 2024-25 and that updates happen at three points: season start, end of the January window, and season end. The 2026-27 history (5 commits in about 16 weeks) is consistent with that, and offers no weekly guarantee.
- **Manifest gap:** During the fetch, GitHub returned rate-limit / gateway errors for some 2025-26 commit lookups. `data/raw/MANIFEST.json` therefore records `last_commit_utc: null` for five 2025-26 files. Direct lookups in this audit returned 2026-06-17 for those files. The manifest is not authoritative for those five entries. Rerun `fetch.sh` later to fill them.

---

## 2. Schema audit

### 2.1 Schema comparison across seasons

| Comparison | Result |
|---|---|
| `merged_gw.csv` headers | Identical (46 columns, verified programmatically) |
| `cleaned_players.csv` headers | Identical (20 columns, verified programmatically) |
| `players_raw.csv` headers | 2026-27 adds **4 columns**: `price_change_calibrating`, `price_change_hourly_rate`, `price_change_locked_until`, `price_change_projections`. No columns removed. |
| `teams.csv`, `fixtures.csv`, `player_idlist.csv` | Headers read and compared by eye only. Not verified programmatically. |

**Dictionary vs. actual types (mismatches):**

- `defensive_contribution`: dictionary says `str`; actual is `int` in both seasons (0 to 29 in 2025-26, 0 to 23 in 2026-27).
- `modified`: dictionary says `bool`; actual values are all `False` in both seasons, so the column carries no information.
- `position` (text) and `element_type` (int) are both present in `merged_gw` and `players_raw`. They are consistent in the data (see §3).

### 2.2 Candidate identifiers and fields

| Need | Field | Where | Assessment |
|---|---|---|---|
| Within-season player key | `element` (merged_gw), `id` (players_raw) | both | Unique per season. |
| Cross-season player key | `code` (players_raw) | both | **Use this.** `id` is reused across seasons for different players (see §2.3). |
| DOB | `birth_date` | players_raw | 97.74% (2025-26), 97.92% (2026-27) non-null. Not present in `merged_gw`. |
| Team | `team` (merged_gw), `team_code` (players_raw) | both | Present. |
| Position | `element_type` 1–4, `position` GK/DEF/MID/FWD | both | 100% non-null. Code 5 (AM) does not occur in either season. |
| Minutes | `minutes` | merged_gw | 100% non-null. |

### 2.3 Cross-season matching

Verified by the audit script (`cross_season` block in `audit.json`):

- 2025-26 has 841 players. 2026-27 has 672.
- **Matched by `code`: 482** of the 672 current players.
- **New in 2026-27 by `code`: 190.**
- **In 2025-26 but not matched in 2026-27 by `code`: 359.** These are departures, retirements, or identifiers that changed. The data does not say which.
- **`id` is not a usable cross-season key.** 672 of 672 2026-27 `id` values also exist in 2025-26, but 667 of them belong to a different `code` and a different name. Joining on `id` would silently attach the wrong player history.
- **Among the 482 `code` matches:**
  - 470 share a DOB, 0 differ, 12 have a missing DOB on one side.
  - 471 share `element_type`; 11 differ (genuine position changes or recoding; not verified).
  - 472 share the first/last name string; **10 differ**. Of those 10, **8 share the DOB** (probably renames or spelling changes) and **2 have a missing DOB on one side**. *Correction (Prompt 09B):* the earlier wording "2 differ on DOB" was wrong. No shared code has two different DOB values (checked in `spikes/data-feasibility/scripts/finalize_contracts_audit.mjs`). The 10 name differences still need review before any cross-season history is attached to them.

**Feasibility:** cross-season matching is feasible when keyed on `code`, with DOB as a secondary check. Expect about 2% of cases to need manual review.

---

## 3. Preliminary data quality

| # | Finding | Evidence | Impact |
|---|---|---|---|
| Q1 | **Duplicate player-gameweek rows in 2025-26.** 419 `(element, GW)` groups have more than one row. | Audit `duplicate_split`. 409 have different fixture IDs (double gameweeks, expected). **10 are exact duplicate rows** (GW1–9). | Deduplicate by `(element, GW, fixture)` before aggregation. No conflicting duplicates found. |
| Q2 | **Gameweek row counts vary.** | 2025-26: GW33 = 1,077 rows (double gameweek), GW34 = 582 (blank gameweek). 2026-27: GW1 = 610 → GW10 = 672. | Per-gameweek totals are not comparable without accounting for blanks and doubles. |
| Q3 | **`xP` is unreliable for some gameweeks and possibly post-match.** | `xP` is zero for **every row** in 27 of 38 gameweeks in 2025-26 (GW7, 10–23, 25–28, 30–37). In 2026-27, every row is zero in GW2, GW6, GW7, GW8, GW9. Negative values occur (minimum −1.5 in 2025-26, −0.8 in 2026-27). README and dictionary warn of lookahead. | Do not use `xP` unshifted as a feature. Restrict to gameweeks that are not all-zero. Apply `shift(1)` per `element` if used for prediction. Scoped to Prompt 09. |
| Q4 | **`id` is reused across seasons** (see §2.3). | 667 of 672 reused IDs refer to different players. | Use `code` for cross-season keys. Never join on `id` across seasons. |
| Q5 | **10 `code` matches have name strings that differ.** | 8 share DOB; 2 have a missing DOB on one side; 0 DOB conflicts (Prompt 09B correction). | Manual review of the name change before attaching cross-season history. |
| Q6 | **DOB missing for about 2% of players.** | 19 (2025-26) and 14 (2026-27) players have no `birth_date`. | Age unknown for these players. Do not impute. Exclude from age-based views and mark as missing. |
| Q7 | **Age range plausibility.** | Derived age on the reference date 2026-08-01 ranges 16–41 (2025-26) and 16–40 (2026-27). | Plausible. The reference date is an assumption made for this audit. |
| Q8 | **Defensive fields exist but their definitions are not fully documented.** | `tackles`, `recoveries`, `clearances_blocks_interceptions` are int, 100% non-null. `defensive_contribution` is int but the dictionary says str (§2.1). | Treat `defensive_contribution` as **UNVERIFIED** until its definition is confirmed. |
| Q9 | **No type or numeric-text failures.** | `numeric_text_failures` is empty for every file. | Types are consistent. |
| Q10 | **Sanity checks pass.** | No `minutes` above 120 or negative. No goals with zero minutes. | No evidence of corrupt numeric rows. |
| Q11 | **`modified` column is all False.** | Both seasons. | Provides no correction signal. Do not rely on it to detect revised rows. |
| Q12 | **2026-27 is incomplete.** | 10 of 38 gameweeks finished; GW11 fixtures unfinished past kickoff. | Mark 2026-27 aggregates as partial. Do not compare directly to full-season totals. |

---

## 4. Field availability matrix

Status rule applied by `audit.py` (`derive_status`): column absent or 0% filled → MISSING; ≥95% filled → AVAILABLE; otherwise PARTIAL. Caveats from §3 are applied on top. **UNVERIFIED** is used where the column exists but its meaning or provenance cannot be confirmed from the dictionary or the data.

Coverage = share of rows with a non-null value. Nonzero = share of non-null values that are non-zero (numeric columns only).

| Metric | Source column(s) | 2025-26 coverage / nonzero | 2026-27 coverage / nonzero | 2025-26 status | 2026-27 status | Notes |
|---|---|---|---|---|---|---|
| Age / DOB | `players_raw.birth_date` | 97.74% | 97.92% | AVAILABLE | AVAILABLE | ~2% missing. Not in merged_gw. |
| Player identity (within season) | `id`, `element`, `code` | 100% | 100% | AVAILABLE | AVAILABLE | |
| Player identity (cross-season) | `code` | 482 of 672 matched | — | PARTIAL | | See §2.3 and Q5. |
| Position (codes) | `element_type` | 100% | 100% | AVAILABLE | AVAILABLE | 1–4 only. |
| Position (text) | `merged_gw.position` | 100% | 100% | AVAILABLE | AVAILABLE | Consistent with `element_type`. |
| Minutes played | `minutes` | 100% / 38.6% | 100% / 47.0% | AVAILABLE | AVAILABLE | Nonzero share is per-gameweek, so it is low by design. |
| Goals | `goals_scored` | 100% / 3.1% | 100% / 3.7% | AVAILABLE | AVAILABLE | |
| Assists | `assists` | 100% / 3.0% | 100% / 3.5% | AVAILABLE | AVAILABLE | |
| Expected goals (xG) | `expected_goals` | 100% / 18.1% | 100% / 22.7% | AVAILABLE | AVAILABLE | Provenance (FPL API vs Understat) not confirmed; see §5. |
| Expected assists (xA) | `expected_assists` | 100% / 26.6% | 100% / 31.7% | AVAILABLE | AVAILABLE | As xG. |
| Expected goal involvements | `expected_goal_involvements` | 100% / 29.6% | 100% / 35.8% | AVAILABLE | AVAILABLE | As xG. |
| Expected points (xP) | `xP` | 100% / 17.1% | 100% / 31.0% | **PARTIAL** | **PARTIAL** | Q3: all-zero gameweeks and lookahead risk. |
| ICT (influence / creativity / threat) | `influence`, `creativity`, `threat`, `ict_index` | 100% / 37.2% | 100% / 45.2% | AVAILABLE | AVAILABLE | FPL composite; definition is documented as proprietary. |
| Tackles | `tackles` | 100% / 21.2% | 100% / 25.7% | AVAILABLE | AVAILABLE | Dictionary says "when available" for defensive stats; here always present. |
| Recoveries | `recoveries` | 100% / 32.3% | 100% / 39.0% | AVAILABLE | AVAILABLE | |
| Clearances / blocks / interceptions | `clearances_blocks_interceptions` | 100% / 27.4% | 100% / 32.8% | AVAILABLE | AVAILABLE | |
| Defensive contribution | `defensive_contribution` | 100% / 32.7% | 100% / 39.8% | **UNVERIFIED** | **UNVERIFIED** | Type mismatch with dictionary (Q8). |
| Passes (total / completed) | — | — | — | MISSING | MISSING | No pass-count column in either season. |
| Progressive passes / carries | — | — | — | MISSING | MISSING | Not in the data. |
| Shots / shots in box | — | — | — | MISSING | MISSING | Not in the data. Understat not present for target seasons. |
| Dribbles / take-ons | — | — | — | MISSING | MISSING | Not in the data. |
| Key passes | — | — | — | MISSING | MISSING | Not in the data. |

**Consequences for scouting requirements:**

- **Available with confidence:** position, minutes, goals, assists, xG/xA/xGI (pending provenance), ICT, tackles/recoveries/defensive actions.
- **Not available from these files:** passing quality, progression, shot profile, dribbling, key passes. Any tactical role or style metric that needs them is **blocked** for this source. Prompt 09 must not derive them. A second source with a licence review is needed.
- **Partial:** `xP` (lookahead and all-zero gameweeks), cross-season identity.

---

## 5. Source and licensing review

Sources checked: `LICENSE`, `README.md`, `DATA_DICTIONARY.md`, GitHub repository metadata (via API), and the terms pages of the underlying sources.

### 5.1 Code vs. data

- **Code licence:** `LICENSE` is the MIT licence, copyright "2017-19 Vaastav Anand". It applies to the repository's code.
- **GitHub metadata:** the repo's detected licence is `Other` (`NOASSERTION`). GitHub does not classify the file as standard MIT, probably because of the data-ownership sentence appended to `LICENSE`.
- **Data ownership statement, verbatim from `LICENSE`:** "The data provided is property of http://fantasy.premierleague.com and https://understat.com I don't own any of the data".
- **Conclusion:** the MIT grant covers the scripts and repository, not the CSV data. The data is third-party data, and the repository author states they own none of it.

### 5.2 Attribution

- The README asks users of the data to link back to the repository and provides a BibTeX citation (Anand, "FPL Historical Dataset", 2022). This is a request, not a licence term, but it should be followed for any public use.

### 5.3 Underlying source terms: not verified

- **FPL (`fantasy.premierleague.com/terms`):** fetched in this audit; the response contained only the page title, with no terms text. **Unverified.**
- **Understat (`understat.com`):** fetched in this audit; the response was a "We will come back soon" placeholder. **Unverified.**
- The data appears to originate from the official FPL API and from Understat. Which fields come from which source is only partly documented (the dictionary names Understat for an `understat/` folder that is absent for these seasons).

### 5.4 Risks and open questions

| Risk | Status | Consequence |
|---|---|---|
| Public GitHub availability does not grant production usage rights. | Open | Production use requires a rights decision. |
| Whether FPL-derived data may be stored, processed, or redistributed commercially. | Unanswered (terms not retrieved) | Blocks commercial deployment until resolved. |
| Whether scraping/automated collection from FPL or Understat is permitted. | Unanswered | Affects any future live ingestion. |
| Whether the MIT grant is intended to cover the CSVs. | Ambiguous (GitHub reports "Other") | Do not assume MIT covers the CSVs. |
| Attribution required in product. | Requested in README | Must be implemented if the data is used. |
| Source of `expected_goals` / `expected_assists` (FPL vs Understat). | Unverified | Affects which terms apply. |

**Recommendation:** obtain legal or licensing review of FPL and Understat terms before any production or redistribution use. Read the full terms directly. This report does not state what the terms permit.

---

## 6. Missing information

1. Full text of the FPL terms of use and any data-use or API policy.
2. Full text or licence of Understat data use, if its data is used.
3. Provenance of `expected_goals`, `expected_assists`, `expected_goal_involvements`, and `xP` (which upstream source each comes from).
4. Definition of `defensive_contribution` (type and meaning differ from dictionary).
5. Confirmation of which 359 2025-26 players did not appear in 2026-27 (departed, retired, or re-coded), and whether the 10 name-differing code matches are the same person (no DOB conflicts found; Prompt 09B).
6. Whether GW11 2026-27 data is simply not yet committed or whether the source is discontinued for this season.
7. A source for passing, progression, shot, dribble and key-pass metrics. None is in these files.
8. Confirmation that `minutes`, goals and assists in `merged_gw.csv` match `players_raw.csv` season totals (cross-file consistency; not performed in this audit).

---

## 7. Feasibility status

### **CONDITIONAL**

**Why not FEASIBLE:**

- Licence and terms are unresolved for production use (§5).
- Passing, progression, shot and dribble metrics are missing (§4). A tactical/role model would be incomplete.
- `xP` cannot be used without lookahead control (Q3).
- 2026-27 is partial and at least one gameweek behind (§1, Q12).

**Why not BLOCKED:**

- Identity, position, minutes, goals, assists, xG/xA, ICT, and defensive actions are present and well-formed in both seasons (§4).
- Cross-season matching is feasible on `code` (§2.3).
- Known quality problems (duplicates, double gameweeks) have clear fixes (Q1–Q2).

**Conditions to clear before production use:**

1. Written licence decision on FPL and Understat data (§5.4).
2. Deduplicate `merged_gw` on `(element, GW, fixture)` (Q1).
3. Match players across seasons on `code`, never `id` (Q4), with manual review of conflicts (Q5).
4. Exclude `xP` from features, or shift it per player and exclude all-zero gameweeks (Q3).
5. Treat 2026-27 as partial and refresh before use (Q12).
6. Obtain or accept a gap for passing and shot metrics (§4).

---

## 8. Recommendations for Prompt 08

1. **Do not start ingestion yet.** Prompt 08 should be a *design and rights* step, not a data-load step.
2. **Licence first:** draft the licence questions from §5.4 and §6 for review. Record the answer in the report before any database work.
3. **Specify canonical keys and dedupe rules** from §2.3 and Q1 as testable rules: player key = `code`; gameweek row key = `(element, GW, fixture)`; `id` never used across seasons.
4. **Decide the `xP` policy** (exclude vs shift(1)) and record it, to be applied in Prompt 09.
5. **Evaluate a second source for missing metrics** (passing, progression, shots, dribbles), subject to the same terms review. Do not infer these from existing fields.
6. **Re-run `fetch.sh` and `audit.py`** after GW11 is published, and record the new freshness evidence.
7. **Keep the audit reproducible:** pin the manifest SHA-256 values in the Prompt 08 notes so any later change in source data is detectable.

---

## 9. Files produced

- `spikes/data-feasibility/scripts/fetch.sh`: download and manifest (read-only GET requests).
- `spikes/data-feasibility/scripts/audit.py`: stdlib-only schema, quality, and coverage audit. Writes aggregates only (no player names, no row values).
- `spikes/data-feasibility/out/audit.json`: audit output.
- `spikes/data-feasibility/data/raw/` and `MANIFEST.json`: downloaded data, gitignored, not committed.
- `spikes/data-feasibility/.gitignore`, `data/.gitignore`: exclude raw data.
- This report.
