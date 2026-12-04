# Tactical Role Feasibility & Data Contracts (Prompt 09)

**Status:** CONDITIONAL. Two tactical roles are data-feasible in OpenPlay 2025/26. Neither source is cleared for production: licensing is unresolved, FPL dates of birth are unverified, and the FPL–OpenPlay identity link is name-based.
**Scope:** Analysis and reproducible audit only. No scoring, no fit formulas, no substitute metrics, no PostgreSQL / Drizzle / Scouting Engine / MCP / RAG work, no PRD or TDD changes, no raw datasets committed, nothing committed or pushed.
**Approved MVP direction (Option A, phased):** 2025/26 historical tactical scouting on OpenPlay metrics, subject to validation and data rights; 2026/27 limited current-season discovery on FPL metrics only.

**Reproduce:** from `spikes/data-feasibility/`, run `node scripts/tactical_role_audit.mjs`. It reads the gitignored files under `data/raw/` and writes aggregates only to `out/tactical-role-audit.json`. The script's self-tests cover the age rule (leap-day and birthday-boundary cases) and fail the run if they do not pass. It also reuses the Prompt 08 identity rule, and its 2025/26 identity counts reproduce Prompt 08 exactly (436 of 537).

---

## 0. Decisions in one table

| Question | Answer |
|---|---|
| Scoreable tactical roles for MVP (data level) | **2**: Advanced playmaker and Inside forward (both `SUPPORTED`, data level only) |
| Roles that need validation before scoring | Progressive midfielder and Ball-winning midfielder (`CONDITIONAL`) |
| Role excluded | Pressing forward (`NOT_SUPPORTED`: no pressure data in the release) |
| Tactical scoring for 2026/27 | **None.** OpenPlay has no 2026/27 Premier League data. |
| Minimum minutes candidate | 900 OpenPlay `minutes_played` per season (450 and 1,350 shown for comparison) |
| Peer floor candidate | 20 same-season, same-position-group players at 900 min. Checked in Prompt 09B: not binding (lowest role pool at 900 is 25 for sweeper keeper; lowest at 1,350 is 22). Still a proposal until approved. |
| Age eligibility | **Blocked** until DOB is verified. Current counts are candidates only. |
| Production use | **Blocked** by licensing (both sources) and by identity/DOB verification |

---

## 1. U23 coverage

### 1.1 Age reference date (explicit and frozen)

- **Rule:** age = whole completed years from `birth_date` at the evaluation date. A 29 February birthday is recognised on 1 March in non-leap years. The self-tests in the script pin this rule.
- **2025/26 evaluation date: 2026-05-24.** This is the latest Premier League match date in OpenPlay 2025/26. It is derived from the data, not assumed.
- **Sensitivity reference: 2025-08-01** (start of 2025/26). Moving the date changes band membership for **79 players** (default band: 359 at season start vs 338 at 2026-05-24). **Every run must store its evaluation date.**
- **2026/27 evaluation date: 2026-11-08.** This is the latest FPL 2026/27 kickoff with minutes > 0 in `merged_gw.csv`. It is a snapshot date, not a season end.

### 1.2 FPL 2025/26 population and DOB

| Item | Value |
|---|---|
| FPL player rows | 841 |
| Rows with minutes > 0 | 537 |
| DOB missing (`None` or blank) | **19** (2.3%). Excluded from age filters. Not imputed. |
| DOB present but invalid (calendar check) | 0 |
| Age distribution at 2026-05-24 | 26+: 343 · 24–25: 126 · 22–23: 119 · 18–21: 219 · 16–17: 15 · no valid DOB: 19 |

Missing DOB is stored as the literal string `None` in the FPL export. The audit treats `None` as missing. An earlier draft labelled these 19 rows "invalid", which was wrong. The Prompt 07 and 08 reports already count them correctly as missing.

**DOB status:** every DOB here is an unverified single-source FPL value. TDD requires a *verified* DOB for eligibility. The counts below are therefore **candidate counts, not eligible counts.**

### 1.3 Band counts and identity coverage (evaluation date 2026-05-24)

| Band | Players in band | FPL minutes ≥ 900 | Unique OpenPlay match | Unique match and OpenPlay min ≥ 900 |
|---|---|---|---|---|
| **Default 18–23 (inclusive)** | 338 | 73 | **138** | **64** |
| Configurable 16–25 | 479 | 147 | 221 | 128 |
| Strict U23 18–22 (labelled, not default) | 273 | 48 | 103 | 44 |

Default band identity outcomes: 138 unique matches (40.8% of 338), 0 ambiguous, 200 no match.

**Intersection after gates (Prompt 09B; default 18–23, as-of 2026-05-24):**

| Stage | Count |
|---|---|
| In age band (valid DOB) | 338 |
| + unique normalized-name identity match | 138 |
| + FPL birth year within ±1 of OpenPlay estimate | **96** |
| + FPL minutes ≥ 900 and OpenPlay minutes ≥ 900 | **35** |
| + all role columns non-null in played rows | 35 |

The birth-year gate is the step that removes the most players. Before it, 64 players passed at 900 minutes; after it, 35. Strict U23 (18–22) ends at 26 and the configurable 16–25 band at 51. Per role within the default band, at 450 / 900 / 1,350 minutes: advanced playmaker 14 / 10 / 6; inside forward 5 / 4 / 3; progressive midfielder 10 / 9 / 7; ball-winning midfielder 10 / 9 / 7.

Minutes thresholds (default band, FPL minutes): ≥450: 95 · ≥900: 73 · ≥1,350: 49.

### 1.4 Identity coverage and conflicts

- **Whole-population identity (Prompt 08 reproduced):** 436 of 537 FPL players with minutes match uniquely (81.2%). 101 do not match. 0 ambiguous. 0 normalized-name collisions among FPL players.
- **U23 birth-year check (138 default-band unique matches):** FPL birth year equals the OpenPlay `birth_year_est` in 21 (15.2%), differs by one year in 75 (54.3%), and differs by more than one year in **42 (30.4%)**.
- **All 436 matches:** 34 equal, 104 off by one, **298 off by more than one year (68.3%)**.

Interpretation: `birth_year_est` is an estimate and cannot confirm DOB. But the spread is too large to treat name matches as reliable without review. A name match is not a verified identity.

### 1.5 2026/27 (FPL only, no tactical data)

| Band (evaluation date 2026-11-08) | Players | FPL minutes ≥ 450 | ≥ 900 | ≥ 1,350 |
|---|---|---|---|---|
| Default 18–23 | 233 | 46 | **4** | 0 |
| Configurable 16–25 | 355 | 92 | 11 | 0 |
| Strict 18–22 | 176 | 31 | 0 | 0 |

Current-season discovery is thin. Only 4 default-band players reach 900 FPL minutes. Any brief with a 900-minute floor will return very few candidates.

### 1.6 Cross-season FPL identity

| Check | Result |
|---|---|
| Codes in 2025/26 / 2026/27 | 841 / 672 |
| Codes present in both seasons | 482 |
| Shared `code` DOBs: both present and different | **0** (470 equal). 12 have a DOB missing on one side. Corrected in Prompt 09B; see §9. |
| 2026/27 `id` values mapping to a different `code` in 2025/26 | **667 of 672** |
| Duplicate `code` within a season | 0 in either season |

**Conclusion:** `code` is the only usable cross-season FPL key. `id` must never be used as a player key. The 12 shared codes with a missing DOB on one side need DOB completion before age is used across seasons. There are no DOB conflicts. The 10 name differences (Prompt 07) still need review.

---

## 2. Tactical role feasibility

### 2.1 Method and classification rules

The release has **no metric dictionary**. It publishes event type names (`events`), qualifier names (`qualifier_dictionary.csv`), and column names (`player_match_stats.parquet`). It does not publish counting rules. So the audit checks three things per required input:

1. **Column present** in `player_match_stats.parquet` (schema check, not assumed).
2. **Name traceable:** the event type or qualifier named in the release (checked programmatically against `events_eng_2425/2526` and `qualifier_dictionary.csv`). "Documented" in this report means *the name exists*. It does **not** mean the counting rule is published.
3. **Nulls in role rows** (played PL 2025/26 rows at the role's match-level positions).

Classification:
- **NOT_SUPPORTED:** a required input is absent from the schema or release, *or* the same-position peer pool at 900 min is below the candidate floor (20).
- **CONDITIONAL:** all inputs present, but at least one input is undocumented or partial, a concept gap exists, or a required input has nulls.
- **SUPPORTED:** all required inputs present, name-traceable, no nulls, peer floor met. **This is a data-level label.** Licensing and identity gates still apply, and provider counting rules must be validated before Gate B.

Role input sets are **this audit's proposals**. The PRD lists eight role guides but does not define their metrics, so these sets are not approved.

### 2.2 Full screen (all eight PRD roles)

Peer pool = PL 2025/26 players with that OpenPlay modal position and OpenPlay minutes ≥ 900. U23 = unique-matched default-band candidates at ≥ 900 with the role's OpenPlay position. **This column applies the identity and age gates only.** It does not apply the birth-year gate (FPL birth year within ±1 of OpenPlay estimate) or the FPL minutes ≥ 900 gate. Those are applied in §1.3 and in the per-role intersection (`finalize-contracts-audit.json`, `u23_intersection.per_role_default_band`), which gives the post-gate counts at 900 minutes: advanced playmaker 10, inside forward **4**, progressive midfielder 9, ball-winning midfielder 9.

| Role | OpenPlay positions | Peers ≥900 | U23 ≥900 | Status | Basis |
|---|---|---|---|---|---|
| **Advanced playmaker** (candidate) | AMC, AMR, AML | 71 | 18 | **SUPPORTED** (data level) | Key passes, big chances created, assists, through balls: all name-traceable, 0 nulls |
| **Inside forward** (candidate) | AML, AMR, ML, MR, FWL, FWR | 52 | 8 | **SUPPORTED** (data level) | Shots, goals, big chances, dribble attempts: all name-traceable, 0 nulls |
| **Progressive midfielder** (candidate) | DMC, MC | 76 | 16 | **CONDITIONAL** | `progressive_passes` has no release name or rule (undocumented). `passes_completed` and `passes_final_third` are partial (outcome and location rules unpublished). |
| **Ball-winning midfielder** (candidate) | DMC, MC, DMR, DML | 83 | 17 | **CONDITIONAL** | Tackles, interceptions, ball recoveries are traceable. **Concept gap:** no pressure data, so pressing context cannot be measured. |
| Pressing forward | FW, FWL, FWR | 49 | 6 | **NOT_SUPPORTED** | Required `pressures` input absent from schema and release (no Pressure event or qualifier) |
| Sweeper keeper | GK | 25 | 3 | SUPPORTED (screen only) | Keeper sweeper, claims, saves traceable. **Not recommended:** the required set has no distribution metric, so it is too thin to represent the role, and the U23 pool is 3. |
| Defensive centre-back | DC | 71 | 8 | CONDITIONAL (screen only) | `aerials_won` is partial (outcome rule unpublished) |
| Attacking fullback | DL, DR | 54 | 10 | CONDITIONAL (screen only) | `passes_final_third` is partial (location rule unpublished) |

**Candidate set (4):** advanced playmaker, inside forward, progressive midfielder, ball-winning midfielder. The screen-only roles are excluded from the MVP candidate set.

**Recommended MVP scoreable roles: advanced playmaker and inside forward.** Both must be validated against provider counting rules before Gate B. The other two stay disabled, returning `role_not_supported` with `fitScore = null`, until their inputs are validated.

### 2.3 Required inputs per candidate role

| Role | Required input (OpenPlay column) | Release name | Traceability | Null share (role rows) |
|---|---|---|---|---|
| Advanced playmaker | `key_passes` | KeyPass qualifier | documented name | 0 |
| | `big_chances_created` | BigChanceCreated qualifier | documented name | 0 |
| | `assists` | IntentionalGoalAssist qualifier | documented name | 0 |
| | `through_balls` | Throughball qualifier | documented name | 0 |
| Inside forward | `shots` | MissedShots event (plus shot-type events) | documented name | 0 |
| | `goals` | Goal event | documented name | 0 |
| | `big_chances` | BigChance qualifier | documented name | 0 |
| | `dribbles` (attempts) | TakeOn event | documented name | 0 |
| Progressive midfielder | `progressive_passes` | none | **undocumented** | 0 |
| | `passes_completed` | Pass event (outcome map unpublished) | partial | 0 |
| | `passes_final_third` | none (location rule unpublished) | partial | 0 |
| | `key_passes` | KeyPass qualifier | documented name | 0 |
| Ball-winning midfielder | `tackles` | Tackle event | documented name | 0 |
| | `interceptions` | Interception event | documented name | 0 |
| | `ball_recoveries` | BallRecovery event | documented name | 0 |
| | *(concept)* pressing context | Pressure event/qualifier | **absent** | n/a |

Observed role-row totals (for plausibility only, not a score) are in `out/tactical-role-audit.json`.

### 2.4 Sample-size limits

- **Peer pools are not the binding constraint** at 900 min (49–83 per role). The floor of 20 is met everywhere except the screen-only sweeper keeper, which is not a candidate.
- **U23 candidate pools are the binding constraint.** At 900 min, after identity and birth-year gates (Prompt 09B), the advanced playmaker pool is 10, the inside forward pool is **4**, progressive midfielder 9, and ball-winning midfielder 9. Any brief that asks for 3–5 candidates will often return fewer, and the output must say so with limitations. It must not pad the list.
- At 450 min the inside forward pool is 5 and advanced playmaker 14. Sample size per 90 is less stable at that threshold.

---

## 3. Proposed metric data contracts

Contract conventions (apply to all metrics):
- `null` = missing or not observed. `0` = observed zero. Never convert one to the other.
- **Count metrics:** per-90 = `count × 90 / minutes`, where `minutes` is OpenPlay `minutes_played` for the same season and source. Rates (for example `pass_pct`) are **not** normalised per 90.
- **Source tagging:** every value carries `source = openplay | fpl`. Metrics with the same name from different sources are never merged (for example assists: 70.2% exact agreement across matched players, so the two sources are not interchangeable).
- **Excluded from MVP:** `xP` (present in the FPL gameweek files, not in `players_raw`, and carries lookahead / all-zero-gameweek risk per Prompt 07 Q3). Expected-goal fields (OpenPlay xG, FPL xG/xA) are not used by any MVP role input, so they are not contracted here. Any FPL tactical field is also absent (none exists).

| OpenPlay column | Release name | Unit | Per-90 denominator | Traceability | Used by |
|---|---|---|---|---|---|
| `key_passes` | KeyPass qualifier | count | OpenPlay minutes | documented name; counting rule unpublished | Playmaker, Progressive MID |
| `big_chances_created` | BigChanceCreated qualifier | count | OpenPlay minutes | documented name; rule unpublished | Playmaker |
| `assists` | IntentionalGoalAssist qualifier | count | OpenPlay minutes | documented name; conflicts with FPL assists (see §5) | Playmaker |
| `through_balls` | Throughball qualifier | count (attempts) | OpenPlay minutes | documented name | Playmaker |
| `shots` | MissedShots, SavedShot, ShotOnPost, Goal events | count | OpenPlay minutes | documented name | Inside forward |
| `goals` | Goal event | count | OpenPlay minutes | documented name; excludes own goals (Prompt 08) | Inside forward |
| `big_chances` | BigChance qualifier | count | OpenPlay minutes | documented name | Inside forward |
| `dribbles` | TakeOn event (attempts) | count | OpenPlay minutes | documented name; completion not used | Inside forward |
| `progressive_passes` | none | count | OpenPlay minutes | **undocumented** | Progressive MID (blocked) |
| `passes_completed` | Pass event + outcome | count | OpenPlay minutes | partial (outcome label map unpublished) | Progressive MID (blocked) |
| `passes_final_third` | none | count | OpenPlay minutes | partial (location rule unpublished) | Progressive MID, Fullback |
| `tackles` | Tackle event | count | OpenPlay minutes | documented name | Ball-winning MID |
| `interceptions` | Interception event | count | OpenPlay minutes | documented name | Ball-winning MID |
| `ball_recoveries` | BallRecovery event | count | OpenPlay minutes | documented name | Ball-winning MID |

**Minutes contract:** OpenPlay `minutes_played` (expanded, including stoppage time, roughly 12.5% above FPL minutes in matched players) is the only denominator for OpenPlay per-90. FPL minutes are used only for FPL eligibility and FPL-only discovery. Both are reported side by side, never mixed.

**Player/position contract:** role peers use the OpenPlay **modal position by minutes** for the season, excluding `Sub` rows. 63 PL 2025/26 players have no such label (sub-only appearances) and are excluded from peers and role lists. Per-match positions are used only for null checks.

---

## 4. Identity and canonical-player contract

1. **Canonical person key:** an internal `player_id`, mapped from FPL `code`. Never `id` (667 of 672 2026/27 `id` values point to a different `code` in 2025/26).
2. **External IDs:** OpenPlay `player_id` is its own namespace, stored in `player_external_ids(source, external_id, season)` as TDD specifies. No FPL key exists in OpenPlay.
3. **Auto-accept rule (proposed):** a name match is accepted only when the normalised name is unique in both sources, and the FPL team agrees with an OpenPlay team for that season (436 of 436 agreed in Prompt 08), and FPL birth year is within ±1 of `birth_year_est`.
4. **Hold-out rule:** ambiguous names, no-match names, and birth-year conflicts beyond ±1 go to manual review. They are **excluded** from tactical scoring. In the default U23 band, 42 of 138 matches (30.4%) would be held out by the birth-year rule.
5. **DOB contract:** `dob_status` = `unverified_source_value` (FPL) until reviewed evidence exists. Missing (`None` or blank) and invalid (calendar check) are separate states. No DOB is ever inferred from team, name, or `birth_year_est`.

---

## 5. Data-quality and validation requirements

| ID | Requirement | Current audit result |
|---|---|---|
| DQ1 | Event dedupe on `(season, match_id, event_id, event_id_sub)`. Duplicates never double count. | 27 keys (2024/25) and 25 keys (2025/26). About half are `OffsideGiven`. Policy to set before ingestion. |
| DQ2 | No duplicate `(match_id, player_id)` in player-match stats | 0 |
| DQ3 | Played rows with zero minutes are treated as not played | 1 row in 2025/26 |
| DQ4 | Season totals reconcile to event sums (for example xG) | Confirmed in Prompt 08 |
| DQ5 | Minutes basis stated for every per-90 value (OpenPlay minutes only for OpenPlay per-90) | OpenPlay 1.125× FPL in matched players |
| DQ6 | Name collisions checked on every run; any collision → ambiguous | 0 in 2025/26 |
| DQ7 | Evaluation date and snapshot stored with every run | 2026-05-24 and 2026-11-08 (see §1.1) |
| DQ8 | Missing vs invalid DOB distinguished; `None` counts as missing | 19 (2025/26), 14 (2026/27) |
| DQ9 | Every metric tagged with source and unit | Required by contract |
| DQ10 | No raw rows or names in committed output; aggregates only | Audit writes counts only |

---

## 6. Season-specific MVP capabilities

### 6.1 Capability matrix

| Capability | 2025/26 (historical, OpenPlay tactical) | 2026/27 (current, FPL only) |
|---|---|---|
| U23 discovery (18–23 default) | Yes, as **candidates**, DOB unverified | Yes, as **candidates**, FPL minutes only |
| Tactical role scoring | **Advanced playmaker and inside forward only**, after licence and identity gates | **No** |
| Progressive midfielder, ball-winning midfielder | Disabled in MVP (`role_not_supported`) until validated | No |
| Pressing forward | Not supported | No |
| Cross-season player history | Only via `code`. No DOB conflicts; 12 missing-DOB cases need completion review | Same |
| Comparison (up to 3 players) | Same role and season only | FPL metrics, labelled as such |
| Evaluation date | Stored per run (2026-05-24 default) | Stored per run (2026-11-08 default) |

### 6.2 When the system must abstain

**`insufficient_evidence`** (run-level outcome, honest negative result):
- Requested role is valid, but zero candidates pass gating (minutes floor, verified DOB, unique identity, peer floor).
- The requested season has no tactical evidence (any tactical role for 2026/27).
- A required input is null for a candidate, so that candidate's `fitScore` is `null` and the reason is recorded.
- DOB is missing or unverified for a candidate who would otherwise qualify. The candidate is excluded and the exclusion is counted, not imputed.

**`role_not_supported`** (the role itself cannot be scored):
- Role is not in the enabled registry (MVP: advanced playmaker and inside forward only for 2025/26).
- Role is `NOT_SUPPORTED` (pressing forward) or disabled as `CONDITIONAL` (progressive midfielder, ball-winning midfielder) in MVP.
- Any tactical role requested for 2026/27.

Partial results (fewer than the requested limit) are returned with explicit limitations. They are never padded.

---

## 7. Licensing (unresolved)

- **FPL (vaastav/Fantasy-Premier-League):** the repository's MIT licence covers code only. The data-ownership line in `LICENSE` names the FPL and Understat sources, and Prompt 07 §5 left the underlying terms unverified. **Not cleared.**
- **OpenPlay (`data-v0.1.0`):** the pinned release LICENSE is CC-BY 4.0 for the owner's grant, and names WhoScored.com / Opta (Stats Perform) as the event-data source; their terms are unverified. Earlier text quoted the later `main` LICENSE in error. **Not cleared.**
- **Status:** unresolved for both. No clearance is assumed. Nothing in this report or its outputs is redistributable.

---

## 8. Remaining risks and blockers

| # | Risk / blocker | Severity | Mitigation / owner |
|---|---|---|---|
| B1 | **Licensing unresolved for both sources** | Blocker for production | Legal/licence review. Not solved by analysis. |
| B2 | **DOB unverified** (single source; no verification workflow) | Blocker for age eligibility | DOB evidence review for the 138 default-band matches before any real-player output |
| B3 | **Identity via name only.** 30.4% of default-band U23 matches conflict with `birth_year_est` by more than one year; 68% across all matches | Blocker for scoring | Manual validation sample; auto-accept rule in §4 |
| B4 | **Provider counting rules unpublished** (no metric dictionary). Every role input is name-traceable only. | High | Ask the provider; validate a sample of events by hand |
| B5 | **Position labels are a proxy.** OpenPlay per-match positions; 63 players unlabelled. FPL MID is not a tactical role. | High | Validate label accuracy against a hand-checked sample |
| B6 | **No pressure data** | Blocks ball-winning and pressing roles | Out of MVP scope unless a new source is approved (no new providers now) |
| B7 | **Thin current-season pool.** 4 default-band players at 900 FPL min in 2026/27 | High for 2026/27 | Accept as limitation; expose counts |
| B8 | **Minutes basis mismatch** (OpenPlay expanded minutes, 1.125× FPL) | Medium | Contract in §3 |
| B9 | **Evaluation-date sensitivity:** 79 players change band between season start and season end | Medium | Store the date per run (DQ7) |
| B10 | **Event duplicates** (25–27 keys per season) | Low–medium | Dedupe policy (DQ1) |
| B11 | **Thin U23 pools** for inside forward (4 at 900 min after gates) | Medium | Expected limitation; abstain or report fewer candidates |
| B12 | Sweeper keeper and defensive roles: screen only, not validated | Low (not in MVP) | Excluded from MVP |

---

## 9. Corrections to earlier reports

I checked the Prompt 07 and Prompt 08 reports against this audit. The audit **supports** their figures:
- Prompt 08 identity: 436 of 537 matched; 0 name collisions; birth-year consistency 34 equal and 138 within one year (31.7%). Reproduced exactly here.
- Prompt 07 DOB missing: 19 (2025/26) and 14 (2026/27). Reproduced here.
- Prompt 07 `players_raw` column count: 105 (2025/26) confirmed.

Corrections made in Prompt 09B, each backed by `scripts/finalize_contracts_audit.mjs` and `scripts/tactical_role_audit.mjs`:
- **This report, DOB conflicts (§1.6, §6.1, §8):** the earlier "12 DOB mismatches" came from a raw string comparison. Those 12 are missing values on one side. The true DOB conflict count on shared codes is **0**. The earlier version of this report misread Prompt 07 on this point.
- **Prompt 07 report, Q5 and §5 wording:** Prompt 07 says "2 differ on DOB" among the 10 name-differing code matches. Exact cross-tab shows 8 equal, 1 missing on 2025/26 and 1 missing on 2026/27. None differ. The Prompt 07 figure of 12 missing DOBs was already correct. Corrected in place in `data-feasibility-report.md`.
- **xP wording (Prompt 08):** the Prompt 08 report does not mention xP, so there is nothing to correct there. Prompt 07 correctly places xP in the gameweek files (`gws/xPN.csv`), and the audit confirms xP is absent from `players_raw`.
- **DOB labelling:** this audit's first draft labelled the `None` DOBs as "invalid". That was fixed. Missing DOB is now separate from invalid DOB.
- **Prompt 08:** no correction needed. Its figures were re-checked against the audit, and its statements on identity, birth-year and assists agree with the data.

---

## 10. Scouting Engine recommendations (no implementation started)

1. **MVP scoreable roles:** advanced playmaker and inside forward, **2025/26 only**. Progressive midfielder and ball-winning midfielder stay disabled until their inputs are validated (B4, B5, B6).
2. **Minutes policy:** 900 OpenPlay minutes as the default candidate, with 450 and 1,350 as options. The product owner must approve this. Note that 900 gives small U23 pools (inside forward **4** after all gates; 8 if only the identity and minutes gates are applied, see §2.2).
3. **Peer population:** same season, same OpenPlay modal position group, at least 20 peers at the minutes floor. Peers are the full PL pool, not U23 only.
4. **Scoring gates (deterministic):** `fitScore = null` unless every required input is non-null, source-tagged, and name-traceable, and the candidate's identity is auto-accepted under §4.
5. **Age gate:** `verified` DOB only. Until DOB verification exists, the engine reports the candidate count with `dob_status` and returns no eligible list.
6. **2026/27:** discovery and FPL-minute comparison only, labelled as FPL-only, with no tactical role output.
7. **Licence gate:** no real-player output for production until B1 is closed.

**Recommended next development step (after licence and DOB decisions, not started here):** write the data contracts as schema and tests against synthetic fixtures only (no real data committed). Use the contracts in §3–§4 as the spec. Keep Gate A synthetic, and keep Gate B blocked until B1–B3 are closed.

---

## 11. Files

| File | Purpose |
|---|---|
| `docs/spikes/tactical-role-feasibility-report.md` | This report |
| `spikes/data-feasibility/scripts/tactical_role_audit.mjs` | Read-only audit script with self-tests |
| `spikes/data-feasibility/scripts/finalize_contracts_audit.mjs` | Prompt 09B audit: intersection funnel, DOB reconciliation, minutes and peer policy, role input checks, input hashes |
| `spikes/data-feasibility/out/tactical-role-audit.json` | Aggregate outputs only (counts, no names or rows). `out/` is now in `.gitignore` (Prompt 09B). |
| `spikes/data-feasibility/out/finalize-contracts-audit.json` | Prompt 09B aggregate outputs and SHA-256 hashes of every input |
| `docs/spikes/data-contracts-provisional.md` | Provisional data contracts (Prompt 09B) |

**Git:** nothing committed or pushed. The Prompt 09 files are untracked, alongside the earlier Prompt 07 and 08 files.
