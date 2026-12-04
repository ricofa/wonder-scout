# Provisional Data Contracts (Prompt 09B)

**Status:** PROVISIONAL. Not approved for implementation or for real-player output.
**Blocking conditions:** licensing unresolved for FPL and OpenPlay (§9, B1); DOB unverified (B2); identity by name only (B3).
**Evidence:** `spikes/data-feasibility/scripts/finalize_contracts_audit.mjs` and `scripts/tactical_role_audit.mjs`. Aggregates in `out/finalize-contracts-audit.json` and `out/tactical-role-audit.json`. Input hashes are in the first JSON file.
**Scope:** contracts and rules only. No scoring formulas, no fit scores, no database or service code.

---

## 1. Sources and provenance

| Source | Used for | Release / as-of | Licence |
|---|---|---|---|
| OpenPlay (`nlbair/openplay`, tag `data-v0.1.0`) | Historical tactical metrics (2025/26 PL), minutes, positions | Release published 2026-11-03 (Prompt 08). Season as-of 2026-05-24 | Unresolved (pinned LICENSE is CC-BY 4.0 for the owner's grant; event data attributed to WhoScored/Opta, terms unverified) |
| FPL (vaastav repo, `2025-26` and `2026-27`) | Identity key (`code`), DOB, FPL minutes, U23 discovery | 2026/27 as-of 2026-11-08 | Unresolved (MIT covers code only; data-ownership line names FPL and Understat) |

Every stored value carries: `source`, `file`, `release_or_snapshot`, `as_of`, and the input SHA-256 from the audit JSON.

## 2. Season and as-of rules

- **Evaluation date is stored per run.** It is never implied.
- 2025/26: as-of = latest PL match date in OpenPlay = **2026-05-24**. Season-start reference for sensitivity: 2025-08-01. The band changes for 79 players between the two dates.
- 2026/27: as-of = latest kickoff with minutes > 0 in `merged_gw.csv` = **2026-11-08**. Gameweeks with minutes: **10** of 38 (38 is an assumption: standard PL length).

## 3. Metric contracts

All OpenPlay metrics use `source = openplay`. FPL metrics use `source = fpl`. Same-named metrics from different sources are never merged. Example: assists agree on only 70.2% of matched players (Prompt 08).

| Metric | Source column / release name | Unit | Denominator | Null handling | Status |
|---|---|---|---|---|---|
| `key_passes` | `key_passes` / qualifier `KeyPass` | count | OpenPlay `minutes_played` | null = not observed; excluded from per-90 for that row | Documented name. Counting rule unpublished. |
| `big_chances_created` | `big_chances_created` / `BigChanceCreated` | count | OpenPlay minutes | as above | Documented name. Rule unpublished. |
| `assists` | `assists` / `IntentionalGoalAssist` | count | OpenPlay minutes | as above | Conflicts with FPL assists (70.2% exact). Do not interchange. |
| `through_balls` | `through_balls` / `Throughball` | count (attempts) | OpenPlay minutes | as above | Documented name. |
| `shots` | `shots` / `MissedShots`, `SavedShot`, `ShotOnPost`, `Goal` | count | OpenPlay minutes | as above | Documented names. |
| `goals` | `goals` / `Goal` | count | OpenPlay minutes | as above | Documented. Own goals excluded (Prompt 08). |
| `big_chances` | `big_chances` / `BigChance` | count | OpenPlay minutes | as above | Documented name. |
| `dribbles` | `dribbles` / `TakeOn` | count (attempts) | OpenPlay minutes | as above | Completion not used. |
| `tackles` | `tackles` / `Tackle` | count | OpenPlay minutes | as above | Documented. |
| `interceptions` | `interceptions` / `Interception` | count | OpenPlay minutes | as above | Documented. |
| `ball_recoveries` | `ball_recoveries` / `BallRecovery` | count | OpenPlay minutes | as above | Documented. |
| `progressive_passes` | `progressive_passes` (column present) | count | OpenPlay minutes | 0 null rows; 19.4% of DMC/MC rows are 0 | **Blocked.** No release name or rule. Column exists, but its definition is not published. |
| `passes_completed` | `passes_completed` | count | OpenPlay minutes | as above | Partial. Outcome-label map unpublished. |
| `passes_final_third` | `passes_final_third` (column present) | count | OpenPlay minutes | as above | Partial. Location rule unpublished. |
| `aerials_won` | `aerials_won` (column present) | count | OpenPlay minutes | as above | Partial. Outcome rule unpublished. |
| `pressures` | **absent** | — | — | — | Not available. No Pressure event or qualifier in the release. |
| FPL minutes | `minutes` (FPL) | minutes | not normalised | 0 = not played; null not expected | Eligibility and discovery only. Never mixed with OpenPlay minutes. |
| FPL `xP` | `xP` in `gws/xPN.csv` only | expected points | — | — | **Excluded.** Absent from `players_raw`; lookahead and all-zero gameweek risk (Prompt 07). |
| OpenPlay and FPL `xG` / `xA` | not used by any MVP role input | — | — | — | Not contracted. |

**Per-90 rule:** `count × 90 / minutes_played` (OpenPlay, same season). Apply the minutes gate before computing per-90. Rates such as `pass_pct` are not normalised.

**Null rule:** null = not observed, never zero. A player with any null in a role's required columns (on played rows) is **not scored** for that role. The reason is recorded. In the current audit, no role column has nulls on the 2025/26 role rows, and `aerials_won` is the only column with a partial definition.

**Minutes rule:** OpenPlay `minutes_played` is expanded and includes stoppage time. It is about 12.5% above FPL minutes for matched players (433 of 436 higher). Do not combine the two.

## 4. Peer and position contracts

**Historical (2025/26, OpenPlay):**
- Peer = same season, Premier League only, same modal OpenPlay position code list for the role, and `minutes_played` ≥ the threshold.
- Modal position = minutes-weighted position excluding `Sub`. 63 players have no label. They are excluded from peers and role lists and are counted in the audit.
- Coarse groups for reporting: GK = `GK`; DEF = `DC, DL, DR, DMC, DMR, DML`; MID = `MC, MR, ML, AMC, AMR, AML`; FWD = `FW, FWL, FWR`. Role lists use the finer codes.

**Current (2026/27, FPL only):**
- Peers = FPL `element_type` (GK, DEF, MID, FWD). This is too coarse for tactical roles. **2026/27 has no tactical peer group.**

**Cross-source peer mixing is not allowed.** A 2025/26 OpenPlay peer and a 2026/27 FPL player are never compared on the same metric.

## 5. Minutes and peer policy (recommendation; not approved)

| Item | Evidence (audit) | Recommendation |
|---|---|---|
| 2025/26 scoring minimum | 900 OpenPlay minutes: 357 of 537 PL players (66%). 450: 414. 1,350: 285. | **Keep 900** as the scoring minimum. The binding constraint is the U23 pool, not peers. Raising the threshold shrinks the pool further. |
| 2025/26 discovery minimum | U23 default band at 450: AP 14, IF 5, PM 10, BWM 10 (after gates) | Discovery list only, at **450**, flagged "low minutes", never scored. |
| Peer floor | Role peer pools at 900: 25 (sweeper keeper) to 83. At 1,350: 22 to 68. | **Keep 20** as a floor. It is not binding for any candidate role. |
| 2026/27 minimum | Pro-rata: 900 × 10 / 38 = **237 minutes**. 450 × 10 / 38 = **118 minutes**. | Discovery only. Use the pro-rata threshold and flag it as an early-season sample. Show the 38-GW assumption. |
| 2026/27 U23 counts | Default band: 70 at pro-rata 900, 4 at absolute 900 | Report both. Do not present the pro-rata count as full-season evidence. |

## 6. Identity crosswalk rules (proposed)

1. **Canonical key:** FPL `code`. Never `id`. In 2026/27, 667 of 672 `id` values belong to a different `code` in 2025/26.
2. **External key:** OpenPlay `player_id`, stored separately in `player_external_ids(source, external_id, season)`. Neither source's key is used as the other's.
3. **Name normalisation:** lowercase, strip accents, keep `[a-z ]` only. Name = first name + second name.
4. **Name rule:** accept only a normalised name that is unique in both sources. Ambiguous names are rejected. No match is unmatched. In 2025/26: 436 of 537 unique, 0 ambiguous, 101 no match.
5. **Team agreement (Prompt 08):** the FPL team must appear in OpenPlay's team list for that player in 436 of 436 unique matches. Multi-team players (14 in 2025/26) must be handled at player level.
6. **Birth-year gate (proposed):** |FPL birth year − OpenPlay `birth_year_est`| ≤ 1. Default U23 band: 96 of 138 unique matches pass. **42 are held out for manual review.** `birth_year_est` is an estimate, so this gate cannot verify identity.
7. **Status values:** `unique_match`, `reviewed_match`, `no_match`, `conflict`. Unmatched and conflicting rows are excluded from joins. They are never guessed.
8. **Cross-season FPL:** join on `code` only. DOB must match or be missing on one side. Name differences (10) go to review before history is attached.

## 7. DOB contract

- `dob_status` values: `unverified_source_value` (current FPL data), `verified` (not yet possible), `missing`, `invalid`.
- **Missing** = null, blank, or the literal `None`. **Invalid** = fails the calendar check. These are separate states.
- Counts: 2025/26 = 19 missing, 0 invalid. 2026/27 = 14 missing, 0 invalid.
- **Cross-season (482 shared codes):** 470 equal, **0 conflicts**, 12 missing on one side (2 in 2025/26, 10 in 2026/27).
- No DOB is imputed. No DOB is inferred from `birth_year_est`, team, or name. A missing DOB is excluded from age views and counted.
- **Age:** whole completed years at the evaluation date. Leap-day birthdays count from 1 March in non-leap years. Five self-tests in the script check this.

## 8. Insufficient-evidence conditions (contract level)

These are rules the future Scouting Engine must follow. They are not implemented here.

| Condition | Outcome |
|---|---|
| Zero candidates after all gates | `insufficient_evidence` (run level) |
| Fewer than 5 candidates (proposal) | Return the list with `pool_status = thin` and the reason |
| Role column null for a candidate on played rows | Candidate excluded from that role; reason recorded |
| DOB missing or unverified for an age-based view | Excluded from that view; counted |
| Identity not unique, or birth year off by more than 1 | Excluded; counted; routed to review |
| Minutes below the threshold for the season | Excluded from scoring; eligible for discovery only where stated |
| Tactical role requested for 2026/27 | `role_not_supported` |
| Role `NOT_SUPPORTED` (pressing forward) or `CONDITIONAL` in MVP (progressive and ball-winning midfielders) | `role_not_supported` |
| Real-player output requested while B1 (licence) is open | **Blocked** (no output) |

Partial results are returned with explicit limitations. They are never padded.

## 9. Remaining blockers

| # | Blocker | Blocks |
|---|---|---|
| B1 | Licence unresolved for FPL and OpenPlay | Any real-player output, storage, redistribution |
| B2 | DOB unverified (single FPL source) | Any age-based eligibility |
| B3 | Identity by name only. 42 of 138 default-band matches fail the birth-year gate | Scoring of matched players without manual review |
| B4 | Provider counting rules not published. Role inputs are name-traceable only | Gate B for every role |
| B5 | Progressive midfielder definition unpublished (`progressive_passes`) | Progressive midfielder role |
| B6 | No pressure data | Ball-winning midfielder context; pressing forward |
| B7 | Thin U23 pools (inside forward: 4 at 900 after gates) | Reliable candidate lists |
| B8 | Assists disagree between sources (70.2%) | Any cross-source assist metric |
| B9 | 2026/27 pool is early-season (10 gameweeks) | Current-season discovery quality |
| B10 | Position labels are proxies (63 unlabelled) | Peer accuracy |
| B11 | Event duplicate keys (27 and 25 per season, about half `OffsideGiven`) | Event-level ingestion until a dedupe rule is tested |

## 10. Readiness for Prompt 10 and 11 in parallel

The Prompt 10 and Prompt 11 specifications are not in this session. The readiness call below uses only this spike's evidence.

- **Ready in parallel, on synthetic fixtures only:** writing the contracts in §3–§8 as schema and tests. No real data is committed or loaded.
- **Not ready:** any ingestion, storage, or output that uses real players. Blocked by B1 and B2. B3 also blocks scoring of matched players.
- **Decisions needed before real data:** licence (B1), DOB verification route (B2), approval of the 900 scoring minimum and 450 discovery minimum (§5), and approval of the peer floor (20).

## 11. Repository hygiene

- `spikes/data-feasibility/.gitignore` now ignores `out/` (generated audit outputs). Raw data stays ignored under `data/raw/`.
- Scripts and reports are reproducible and should be committed with the report. Raw datasets must not be.
- Nothing has been committed or pushed.
