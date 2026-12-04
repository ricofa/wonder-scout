# OpenPlay Feasibility Report (Prompt 08): Technical Audit and FPL Comparison

**Status:** CONDITIONAL
**Date:** 2026-11-25
**Scope:** OpenPlay release `data-v0.1.0`, Premier League only (`comp = 'eng'`). Read-only analysis. No raw third-party data is committed. No Anvia component, PRD, or TDD was changed. No PostgreSQL, Drizzle, Scouting Engine, MCP, or RAG was built.
**Companion report:** `docs/spikes/data-feasibility-report.md` (Prompt 07, FPL, status CONDITIONAL).
**Reproduce:** `spikes/data-feasibility/scripts/openplay_fetch.sh`, then `node scripts/openplay_audit.mjs` (from `spikes/data-feasibility/`). Aggregates are written to `spikes/data-feasibility/out/openplay-audit.json`.

---

## 1. Decision summary

- **OpenPlay can complement FPL for historical Premier League event metrics** (2014/15 to 2025/26). It has full match coverage, metrics FPL does not publish (shots, key passes, progressive passes, dribbles, tackles won, interceptions), and a documented definition for each.
- **OpenPlay cannot replace FPL.** It has no 2026/27 Premier League data, no date of birth (only an estimated birth year that is systematically inconsistent with FPL), and no key shared with FPL. Name matching resolves about 81% of FPL players who played in 2025/26.
- **The licence is the main blocker.** The pinned release is CC-BY 4.0 for the owner's grant, but its event data is attributed to WhoScored.com / Opta (Stats Perform), whose terms are unverified. Neither permits assuming commercial or public redistribution.
- **Decision: CONDITIONAL.** The conditions are in §8. Until they are met, OpenPlay may be used only for internal, non-redistributed feasibility analysis.
- **No datasets are merged.** Any cross-source link must be a reviewed crosswalk table, not a join that silently changes either source.

---

## 2. Method and reproducibility

**Source.** GitHub repository `nlbair/openplay`, release tag `data-v0.1.0`. Release `published_at` 2026-11-03T06:57:53Z; 142 release assets. Repository `pushed_at` 2026-11-23T18:51:45Z. GitHub reports the repository licence as `NOASSERTION` (not a recognised SPDX licence).

**Download.** `scripts/openplay_fetch.sh` downloads 12 release files: the 8 data files the audit reads (`matches`, `players`, `player_match_stats`, `coverage.csv`, `known_gaps.csv`, `data_issues.csv`, and the 2024/25 and 2025/26 event files), `competitions.parquet` and `teams.parquet` (reference only, not read by the audit), and the two manifests. The local folder holds 26 files: those 12, plus `qualifier_dictionary.csv`, `lineups.parquet`, `team_match_stats.parquet`, `shots.parquet`, and the event files for 2014/15 to 2023/24. The extra files were downloaded for inspection and are not used by the audit. All files are in `spikes/data-feasibility/data/raw/openplay/data-v0.1.0/`, which is gitignored.

**Integrity.**
- `SHA256SUMS.txt`: 24 of 24 locally present data files match. Two manifests (`checksums.json` and `SHA256SUMS.txt` themselves) are not self-listed.
- `checksums.json` (140 entries): 24 of 24 downloaded files match on SHA-256 and byte size. 116 entries were not downloaded.
- One download returned HTTP 504 on the first attempt and succeeded on retry. The retry was verified like the rest.

**Tooling.** The environment has no `pip`, `ensurepip`, or `uv` for the system Python. Parquet is read with Node `@duckdb/node-api`, pinned exactly to `2.0.0-r.1` (published 2026-10-21, which is at least 14 days old under the repo's release-age policy). `2.0.1-r.1` (2026-11-20) was excluded as too new. The package lives in `spikes/data-feasibility/package.json` with its lockfile.

**Reference date.** Season codes follow OpenPlay: `2425` = 2024/25. The audit uses no assumed reference date.

---

## 3. Verified findings: OpenPlay audit

All numbers below come from `out/openplay-audit.json`, produced by `scripts/openplay_audit.mjs`.

### 3.1 Premier League coverage

| Season code | Season | Matches played | With events | Gaps | Coverage | Matches with data issues |
|---|---|---:|---:|---:|---:|---:|
| 1415 | 2014/15 | 380 | 380 | 0 | 100% | 0 |
| 1516 | 2015/16 | 380 | 380 | 0 | 100% | 0 |
| 1617 | 2016/17 | 380 | 380 | 0 | 100% | 0 |
| 1718 | 2017/18 | 380 | 380 | 0 | 100% | 0 |
| 1819 | 2018/19 | 380 | 380 | 0 | 100% | 0 |
| 1920 | 2019/20 | 380 | 379 | 1 | 99.74% | 0 |
| 2021 | 2020/21 | 380 | 380 | 0 | 100% | 1 |
| 2122 | 2021/22 | 380 | 377 | 3 | 99.21% | 1 |
| 2223 | 2022/23 | 380 | 380 | 0 | 100% | 0 |
| 2324 | 2023/24 | 380 | 380 | 0 | 100% | 0 |
| 2425 | 2024/25 | 380 | 380 | 0 | 100% | 0 |
| 2526 | 2025/26 | 380 | 380 | 0 | 100% | 0 |

- **Season 2026/27 (`2627`) does not exist** in OpenPlay's data. The Premier League's last season code is `2526`. The only `2026` code is the FIFA World Cup (`wc`, 104 matches).
- **Freshness.** The latest Premier League match is 2026-05-24. Scrape timestamps are 2026-11-02 to 2026-11-03. The dataset is complete through 2025/26, with no in-season updates.
- **Data issues** (`data_issues.csv`): 2020/21 and 2021/22 each have one `few_events` match and one `score_differs_from_events` match. Known gaps (`known_gaps.csv`): 1 match in 2019/20 and 3 in 2021/22.

### 3.2 Players table (`players.parquet`)

- 20,782 rows; `player_id` is unique (20,782 distinct).
- Repeated display names: 264 rows share a name with another row. Names are not unique identifiers.
- **No date of birth field.** Columns are `birth_year_est`, `height_cm`, `weight_kg`, `main_position`, and `n_squads`. `birth_year_est` is documented as "match year minus listed age (can be off by one)".
- `birth_year_est` is null for 3 players. `main_position` is null for 7,341 (35.3%).
- `birth_year_est` ranges from 1960 to 2010.

### 3.3 Player-match statistics (`player_match_stats.parquet`, Premier League)

| Season | Rows | Matches | Players | Duplicate (match, player) keys | Median minutes (played) | Played with 0 minutes |
|---|---:|---:|---:|---:|---:|---:|
| 2324 | — | 380 | — | 0 | 92 | 2 |
| 2425 | 11,567 | 380 | 562 | 0 | 87 | 3 |
| 2526 | 11,492 | 380 | 537 | 0 | 89 | 1 |

- **No duplicate keys** on `(season, match_id, player_id)` in any Premier League season.
- **No nulls** in the 24 key columns checked (identifiers, minutes, position, starts, goals, assists, xG, xA, shots, passes, dribbles, tackles, interceptions, and others). The maximum null share is 0 across all 12 Premier League seasons.
- **Goals reconcile with match scores.** For every Premier League season, the sum of `goals + own_goals` in player-match stats equals the sum of home and away scores, except 2020/21 and 2021/22 (1,020 vs 1,024; 1,060 vs 1,061), which are the two flagged `score_differs_from_events` matches.
- **Position codes** (2025/26): 16 codes plus `Sub`. Examples: `DC`, `DMC`, `MC`, `FW`, `GK`, `AMC`, `DR`, `DL`, `AMR`, `AML`, `FWL`, `FWR`, `ML`, `MR`. Codes are source-specific, not FPL's four types.

**Season totals (Premier League, from player-match stats):**

| Metric | 2024/25 | 2025/26 |
|---|---:|---:|
| Goals (excl. own goals) | 1,082 | 1,005 |
| Own goals | 33 | 40 |
| Assists | 804 | 690 |
| xG | 1,093.65 | 1,099.20 |
| xA | 810.58 | 760.91 |
| Shots | 9,883 | 9,543 |
| Shots on target | 3,368 | 3,079 |
| Key passes | 7,414 | 6,914 |
| Progressive passes | 16,338 | 16,152 |
| Dribbles attempted | 14,577 | 13,511 |
| Dribbles completed | 5,953 | 5,213 |
| Tackles | 13,372 | 12,670 |
| Tackles won | 7,991 | 7,518 |
| Interceptions | 6,033 | 6,289 |
| Ball recoveries | 31,597 | 30,575 |

These totals are internally consistent (see §3.4), but they have not been checked against any external season table.

### 3.4 Event table (`events_eng_2425.parquet`, `events_eng_2526.parquet`)

| Season | Event rows | Matches | Shots | Shots with null xG | Non-shots with xG | Events with null player | Event xG sum |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2425 | 579,473 | 380 | 9,883 | 47 (0.5%) | 0 | 5,941 (1.0%) | 1,093.65 |
| 2526 | 577,884 | 380 | 9,543 | 55 (0.6%) | 0 | 6,040 (1.0%) | 1,099.20 |

- **Event xG equals player-level xG** in both seasons (1,093.65 and 1,099.20), so the event and player-match tables agree.
- **Duplicate keys** on `(season, match_id, event_id, event_id_sub)`: 27 keys (54 rows) in 2024/25, and 25 keys (50 rows) in 2025/26. About half of the duplicated rows are `OffsideGiven`, which the dictionary documents. The other half are ordinary events (passes, aerials, fouls, and so on), which the dictionary does not explain. A deterministic deduplication rule is therefore **not verified**. Any ingestion must test for duplicates and make an explicit choice (for example `team_event_id` and row order).
- **Event types** (2025/26, top): `Pass` 362,739; `BallRecovery` 30,575; `BallTouch` 26,492; `Aerial` 24,008; `Clearance` 21,134; `Foul` 16,452; `TakeOn` 13,511; `Tackle` 12,670; `CornerAwarded` 7,598; `Dispossessed` 6,575; `Interception` 6,289; `BlockedPass` 5,626.

### 3.5 Metric definitions (from `DATA_DICTIONARY.md`, not independently verified)

- **Progressive pass:** completed, not from set pieces, starting at x ≥ 40, ending at least 25% closer to the goal centre.
- **Key pass:** an event that sets up a shot, linked back through `related_event_id`; assists are a subset.
- **Assist:** a key pass whose shot was a goal (own goals excluded).
- **xA:** sum of xG of the shots the player set up.
- **xG:** from OpenPlay's own xG model. Blank for own goals and shots from the team's own half.
- **Minutes played:** expanded minutes, counting stoppage time. A full match is usually 93 to 100 minutes.
- **Position:** position at kickoff.

---

## 4. Comparison with FPL (2025/26)

### 4.1 Season and player coverage

| Item | OpenPlay | FPL (`vaastav/Fantasy-Premier-League`) |
|---|---|---|
| Premier League seasons | 2014/15 to 2025/26 (12) | 2025/26 complete; 2026/27 partial (10 of 38 gameweeks finished, per Prompt 07 §1) |
| Players, 2025/26 | 537 played; 537 squad players in `player_match_stats` | 841 in `players_raw`; 537 with minutes > 0 |
| 2026/27 | **Absent** | Present (partial) |
| Freshness | Complete through 2025/26; no in-season updates | Irregular; Prompt 07 §1 |

### 4.2 Identity mapping

OpenPlay has no key shared with FPL. Matching uses normalized player name (lowercase, accents stripped, punctuation removed), and a name counts as matched only when it is unique in OpenPlay's 2025/26 Premier League data.

**Results (FPL players with minutes > 0, n = 537):**

| Status | Count | Share |
|---|---:|---:|
| Unique name match | 436 | 81.2% |
| No name match | 101 | 18.8% |
| Ambiguous name | 0 | 0% |

- OpenPlay has 0 normalized-name collisions across its 537 Premier League 2025/26 players, so no matches were made by guessing.
- Of the 436 unique matches, the FPL team (after mapping `Spurs` → `Tottenham` and `Nott'm Forest` → `Nottingham Forest`) appears in OpenPlay's team list for that player in **436 of 436** cases.
- 101 OpenPlay players have no FPL name match. The counts are equal, which suggests naming variants, but the cause is **not verified**. Manual review is needed before any crosswalk is used.
- 14 OpenPlay players appear for more than one team in 2025/26, so team-level joins would miss them.

### 4.3 Conflicting or incompatible statistics (matched players, n = 436)

| Metric | Agreement | Totals (FPL vs OpenPlay) | Interpretation |
|---|---|---|---|
| Goals | **100% exact** (436/436) | 784 vs 784 | Consistent. Both exclude own goals. |
| Assists | **70.2% exact** | 750 vs 554 | **Conflict.** Cause not verified; plausible causes are differing attribution rules and OpenPlay's linkage of key passes to goal shots. |
| xG | Pearson r = 0.989; median absolute difference 0.13 | 835.07 vs 859.19 (+2.9% OpenPlay) | Strongly correlated, but **not interchangeable**. Models differ. |
| Minutes | **0.7% exact** (3/436); OpenPlay higher in **433 of 436** | 595,683 vs 670,320 (ratio 1.125) | **Definitional, not an error.** OpenPlay counts expanded minutes including stoppage time. Within 90 minutes: 27.1%. |
| Date of birth | No DOB in OpenPlay | FPL `birth_date` present (97.7% filled, per Prompt 07) | OpenPlay `birth_year_est` is **unusable as date of birth** (see below). |
| Position | Broad group agrees, fine codes do not | See below | OpenPlay codes are finer than FPL's four types. |

**Birth year check (matched, minutes > 0, n = 436; FPL year minus OpenPlay `birth_year_est`):**

| Difference (years) | −1 | 0 | +1 | +2 | +3 | +4 | +5 | +6 | +7 | +8 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Players | 4 | 34 | 100 | 92 | 81 | 66 | 30 | 21 | 5 | 3 |

Only 34 (7.8%) match exactly. A further 104 (23.9%) are exactly one year off, so 138 (31.7%) are within one year. The spread is systematic (skewed positive), not random off-by-one noise. This means either `birth_year_est` is computed from an age that does not match the season it is attached to, or FPL's `birth_date` is wrong for many players. **This audit cannot say which.** Neither field should be used for age until this is resolved.

**Position crosstab (matched, minutes > 0):**

| FPL type | Count | OpenPlay codes (most common) |
|---|---:|---|
| 1 GK | 27 | GK 27 (100%) |
| 2 DEF | 154 | DC 76, DL 33, DR 33, DMR 6, null 3, DML 2, DMC 1 (142 of 154 are DC/DL/DR) |
| 3 MID | 202 | MC 52, AMC 31, AMR 23, DMC 23, null 23, AML 20, FW 10, FWR 5, FWL 3, MR 3, ML 3, DC 2, DR 2, DL 1, DML 1 |
| 4 FWD | 53 | FW 44, null 6, AMC 2, AMR 1 |

GK and defender groups agree well. Midfielders are split across midfield, defensive midfield, and forward codes (18 of 202 are FW/FWL/FWR), so OpenPlay codes are not a drop-in replacement for FPL positions.

### 4.4 Metric availability matrix

Legend: **Y** = present and documented; **P** = present but with a caveat; **N** = not present; **U** = unverified.

| Metric | OpenPlay | FPL | Notes |
|---|:---:|:---:|---|
| Minutes played | Y | Y | Definitions differ (see §4.3). |
| Goals | Y | Y | Exact agreement. |
| Assists | Y | Y | Conflict in §4.3. |
| xG | Y | Y | Different models; r = 0.989. |
| xA | Y | Y (`expected_assists`) | Not compared for matched players in this audit. |
| Shots (total, on target, inside/outside box) | Y | N | FPL has no shot counts. |
| Key passes | Y | N | |
| Progressive passes | Y | N | Definition in §3.5. |
| Passes attempted and completed | Y | N | |
| Dribbles (take-ons) | Y | N | |
| Tackles, tackles won | Y | P (`tackles`) | FPL: aggregate column only. |
| Interceptions, ball recoveries | Y | P (`clearances_blocks_interceptions`) | FPL combines three actions. |
| Clean sheets, saves | P | Y | OpenPlay has `saves`; not compared in this audit. |
| Bonus points, BPS, ICT, defensive contribution | N | Y | FPL-specific scoring systems. |
| Event coordinates | Y | N | 0–100 scale; event-level. |
| Date of birth | N | Y (~98%) | OpenPlay `birth_year_est` unusable (§4.3). |
| Stable player key | P | Y (`code`) | OpenPlay `player_id` has no FPL key. |
| 2026/27 season | N | P (partial) | |

---

## 5. Licensing and provenance

**Pinned release licence (`data-v0.1.0`, commit `ac0bd9a`, LICENSE verbatim, re-checked 2026-12-04):**

> Creative Commons Attribution 4.0 International (CC-BY 4.0) … You may share and adapt the data for any purpose, including commercially, as long as you give credit: openplay (Noah Bair), https://github.com/nlbair/openplay. The underlying match event data was collected from public match pages on WhoScored.com, which show data from the Opta feed (Stats Perform). openplay is not affiliated with or endorsed by them. Rights holders who want material removed can email [contact].

**Correction:** earlier versions of this section quoted the later `main` LICENSE (commit `3ea39b0f4c`, 2026-11-23), which drops the CC-BY reference and the WhoScored/Opta sentence. That text is not the pinned release.

**Assessment (not legal advice):**
- The CC-BY 4.0 grant is the owner's grant only. It covers rights the repository owner holds, not the upstream event data.
- The upstream provider is **named** in the pinned release as WhoScored.com, showing Opta (Stats Perform) data. Their terms were not readable (WhoScored returned 403); Stats Perform's terms also returned 403. Upstream rights are **unverified**.
- The README's "Source and takedown" section invites rights-holder removal requests, so rights are not settled.
- The FPL licence is also **unverified** (Prompt 07 §5.3; see the 2026-12-04 Prompt 23D review).

**Practical consequence:** OpenPlay data may be used for internal feasibility analysis only, and must not be committed, redistributed, or used in a commercial product until counsel reviews the provenance. The local folder is gitignored.

**README statements checked:** the README states that source stats "can differ slightly from figures published elsewhere". This is a data-quality disclosure, not a provenance statement.

---

## 6. Risks and limitations

| # | Risk | Severity | Evidence | Mitigation |
|---|---|---|---|---|
| R1 | Licence and provenance unclear; underlying provider unnamed | **High (blocking for redistribution)** | §5 | Counsel review; internal use only until cleared |
| R2 | No 2026/27 Premier League data | High for current-season use | §3.1 | Use FPL for the current season |
| R3 | No date of birth; `birth_year_est` systematically inconsistent with FPL | High for age-based features | §4.3 | Do not use for age. Keep FPL DOB as the source; flag conflicts |
| R4 | No shared player key; name matching resolves about 81% | Medium | §4.2 | Crosswalk table with manual review; never silent join |
| R5 | Assists disagree with FPL (70% exact; totals differ) | Medium | §4.3 | Document definitional difference; prefer one source per metric |
| R6 | Minutes definition differs (stoppage time) | Medium | §4.3 | Use FPL minutes for playing time; OpenPlay for per-90 with stated definition |
| R7 | Duplicate event keys, partly undocumented | Medium | §3.4 | Deduplication rule required and tested before use |
| R8 | Position taxonomy differs; 7% of players have no `main_position` | Medium | §3.2, §4.3 | Map positions explicitly; treat null as missing |
| R9 | Season totals not checked against an external reference | Low–medium | §3.3 | Spot-check against an independent season table before reliance |
| R10 | Single release (`data-v0.1.0`), no versioning or changelog | Medium | Release metadata | Pin release and checksums; re-verify on each update |
| R11 | Release has 142 assets; the audit reads 8 data files | Low | §2 | Scope limited to Premier League by design |
| R12 | Names with accents, hyphens, and apostrophes could change the match rate | Low | §4.2 | Normalization is documented; 101 unmatched not yet reviewed |

---

## 7. Recommended data-source strategy

**Primary source: FPL** (already the Prompt 07 candidate).
- Player identity (`code`), date of birth (`birth_date`), FPL positions, and minutes for all Premier League seasons it covers.
- Only source for 2026/27.
- Remains subject to its own licence review (Prompt 07 §5).

**Secondary source: OpenPlay**, conditional on licence clearance.
- Historical Premier League event-derived metrics (2014/15 to 2025/26) that FPL does not provide: shots, key passes, progressive passes, dribbles, tackles won, interceptions, and event coordinates.
- Used only for metrics it uniquely provides, with its definitions stated alongside every figure.
- Never used for date of birth, for 2026/27, or as a replacement for FPL minutes.

**Crosswalk (not a merge).** A reviewed table mapping FPL `code` to OpenPlay `player_id`, built from the name-matched set in §4.2, with a status per row (`unique_match`, `reviewed_match`, `no_match`, `conflict`). Unmatched and conflicting rows are excluded from joined analyses, not guessed.

**Do not merge either dataset into a single table.** Each source keeps its own schema, definitions, and provenance.

---

## 8. Final decision: CONDITIONAL

OpenPlay is **feasible as a complementary historical source** under these conditions:

- **C1 (blocking):** Written clearance of the licence and provenance for the intended use (internal analysis versus product use). Until then, no redistribution and no commit of raw data.
- **C2:** A reviewed FPL-to-OpenPlay crosswalk with a documented rule for the 101 unmatched players and the 14 multi-team players.
- **C3:** A tested deduplication rule for event keys (§3.4) before any event-level metric is used.
- **C4:** Explicit metric definitions carried with every figure: assists, minutes, and position mappings (§4.3).

**Not feasible for:** date of birth, 2026/27 coverage, or replacing FPL.

**Would become BLOCKED** if C1 cannot be satisfied for the intended use. At that point the historical event metrics would need a different source.

---

## 9. Next engineering decision (for the user; no implementation started)

1. **Is internal, non-redistributed analysis of OpenPlay acceptable while licensing is reviewed?** If not, the decision becomes BLOCKED and the historical-metrics plan needs another source.
2. **Which metrics are needed from OpenPlay?** This sets the scope of C3 and C4.
3. **Who owns the crosswalk review (C2)?** It needs manual checks on about 100 players.

Prompt 08 stops here. No ingestion, schema, or Scouting Engine work has been done.

---

## 10. Assumptions and unverified items

- **Unverified:** the cause of the assist conflict (§4.3); the cause of the 101 unmatched names; the cause of the birth-year spread; whether either DOB or `birth_year_est` is correct; whether the 2025/26 season totals match an external reference; the underlying event provider's identity and terms; FPL licence terms (Prompt 07 §5.3).
- **Assumed:** the normalized-name match is the right identity signal when a name is unique within the season. This is an assumption, not a verified rule.
- **Not checked:** OpenPlay's xG model calibration; the `qualifier_dictionary.csv` contents; `team_match_stats`, `shots`, and `lineups` tables; releases other than `data-v0.1.0`.
- **Date-of-birth check:** the 2026-08-01 reference date used in Prompt 07 was not needed here; birth years were compared directly.

---

## 11. Files produced

| File | Status | Purpose |
|---|---|---|
| `docs/spikes/openplay-feasibility-report.md` | New, uncommitted | This report |
| `spikes/data-feasibility/scripts/openplay_fetch.sh` | New, uncommitted | Downloads and verifies release files |
| `spikes/data-feasibility/scripts/openplay_audit.mjs` | New, uncommitted | Read-only audit (DuckDB) writing aggregates only |
| `spikes/data-feasibility/out/openplay-audit.json` | New, uncommitted | Aggregate audit output (no row-level data) |
| `spikes/data-feasibility/package.json`, `package-lock.json` | New, uncommitted | Pins `@duckdb/node-api` at `2.0.0-r.1` |
| `spikes/data-feasibility/.gitignore` | Modified, uncommitted | Adds `node_modules/` |
| `spikes/data-feasibility/data/raw/openplay/` | Gitignored (via `data/raw/`) | Raw release files, not committed |
| `spikes/data-feasibility/node_modules/` | Gitignored | DuckDB package |

No commit or push has been made.
