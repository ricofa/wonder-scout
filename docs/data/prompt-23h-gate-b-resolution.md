# Prompt 23H — Gate B resolution status (2026-12-04)

**Gate B: still BLOCKED (B2, B3, B4 and methodology acceptance open). Gate C: NOT APPROVED.** This note records what was verified in this pass. It does not change the verdict in `prompt-23-gate-b.md`.

## B1 — permission record (owner attestation)

- The owner stated permission to use FPL and OpenPlay for personal learning and non-commercial projects.
- Recorded as a `SourcePermission` for each pinned manifest, with reviewer "repository owner (owner statement, Prompt 23H)", `reviewedAt` 2026-12-04, scopes `processing` and `temporary_storage` only.
- Not recorded: `storage`, `private_demonstration`, and any Gate C scope. The owner did not grant them.
- Limit: this is an owner attestation, not a reviewed rights document. The Premier League terms cited in `prompt-23-gate-b.md` require written approval for database creation. The owner should confirm whether that statement covers database storage before any persistence.
- Permission JSON files are held outside the repository (session scratchpad) and are not committed.

## Licensing corrections

The four pending corrections (`docs/data/prompt-23-gate-b.md`, `docs/spikes/data-contracts-provisional.md`, `docs/spikes/openplay-feasibility-report.md`, `docs/spikes/tactical-role-feasibility-report.md`) are carried on this branch as uncommitted working-tree changes, pending review.

## Dry-run preparation (real files, no database write)

`spikes/data-feasibility/scripts/prepare_snapshot.mjs` dry-run, permission and checksum gates passed:

| Manifest | Mode | Players | Duplicates removed | DOB verified by adapter | Gate B |
|---|---|---:|---:|---:|---|
| FPL 2025-26 (as of 2026-05-24) | historical | 841 | 10 | 0 | not approved |
| FPL 2026-27 (as of 2026-11-08) | discovery_only, 10/38 GW | 672 | 0 | 0 | not approved |
| OpenPlay PL 2025-26 | historical, 380 matches | 537 | 0 | 0 | not approved |

These match the audited populations in the Prompt 23 report.

## Exact-position mapping (proposed, owner approval required)

The engine's existing vocabulary is the OpenPlay label set (`DC`, `DL`, `DMC`, `AMC`, `FWL`, …). The nine-position taxonomy in the brief has no existing mapping in the code. Proposed mapping, validated so every non-`Sub` OpenPlay label maps to exactly one group (zero unmapped):

| Group | OpenPlay labels |
|---|---|
| GK | GK |
| CB | DC |
| FB | DL, DR |
| DMF | DMC, DMR, DML |
| CMF | MC |
| AMF | AMC |
| RWF | AMR, MR, FWR |
| LWF | AML, ML, FWL |
| FW | FW |

Judgement call for the owner: whether wide midfielders (`ML`, `MR`) belong to LWF/RWF (as proposed) or CMF, and whether wide defensive midfielders (`DMR`, `DML`) belong to DMF (as proposed) or FB. FPL positions are only `GKP/DEF/MID/FWD`, so they cannot provide exact positions.

## Candidate and peer counts (PL 2025/26, OpenPlay, before DOB verification)

Player = minutes-weighted non-`Sub` exact label (alphabetical tie-break), total played minutes across all rows. 63 players with only substitute appearances are excluded.

| Group | Players | ≥450 min | ≥900 min | ≥1,350 min |
|---|---:|---:|---:|---:|
| GK | 39 | 29 | 25 | 22 |
| CB | 92 | 83 | 71 | 59 |
| FB | 71 | 59 | 54 | 46 |
| DMF | 57 | 53 | 49 | 39 |
| CMF | 41 | 37 | 34 | 29 |
| AMF | 46 | 40 | 36 | 27 |
| RWF | 39 | 35 | 27 | 18 |
| LWF | 37 | 31 | 25 | 18 |
| FW | 52 | 47 | 36 | 27 |

**Eligible candidates and peers: 0 in every group.** The engine requires verified DOBs for candidates and peers, and none are verified. Ages (18–23 candidate filter) cannot be applied. Counts above are population evidence only.

The 900-minute floor, minimum 20 peers per exact-position pool, weights and percentile method are unchanged.

## Blocker status

| Item | Status | Needed to resolve |
|---|---|---|
| B1 | Owner attestation recorded for processing and temporary storage | Owner confirms scope for storage; reviewed rights document if required |
| B2 verified DOB | **Blocked** | An independent DOB verification source or reviewer for candidates and peers. Agreement between two exports is not verification |
| B3 identity | **Blocked** | Human review of 101 unmatched, 42 year-conflict and ten name-difference cases, and a canonical crosswalk |
| B4 metric semantics | **Blocked** | Provider counting-rule confirmation and a reviewed validation sample |
| Methodology (weights, minutes, peer policy) | **Blocked** | Owner decision; no change made here |
| TD-30 exact-position pools | Counts computed above; pools need verified DOBs | As B2, plus mapping approval |
| TD-31 `unique_match` labels | Open; no migration in this pass | Unreviewed status enum before any cross-season join |
| TD-32 permission not recorded on re-import | Open | Record each permission review on lineage |

## Prompt 23H-B status (2026-12-04)

- **Backup taken:** `wonderscout_dev` dumped in custom format to the session scratchpad (outside the repository) before any write. Pre-import row counts recorded in the same folder: 4 snapshots, 12 runs, 10 assessments, 50 players, 1,128 metric observations.
- **Permission scopes (owner decisions):** `processing`, `temporary_storage`, `storage` for the three manifests. `wonderscout_dev` designated as the staging database. Evidence reference: owner decisions in this prompt.
- **Unresolved:** `private_demonstration` and any Gate C scope are not granted. Whether the owner statement covers the Premier League database-creation restriction is not independently reviewed.
- **Staging import blocked:** the write to `wonderscout_dev` was denied by the auto-mode permission classifier. No import ran. Database verified unchanged after the denial.
- **Not done:** DOB verification, identity review and DMR/DML validation. DMR/DML remain excluded from the nine-position pools until validated.

## Prompt 23H-C status (2026-12-04)

- **Staging import completed** into `wonderscout_dev` after the owner approval. Retry through the normal permission mechanism, no bypass. Three new snapshots, all `staging`:
  - FPL 2025-26: 841 players, 10 duplicates removed, snapshot `90947da9-704e-4664-91c4-6ec16f372438`
  - FPL 2026-27 (discovery only): 672 players, snapshot `3d780296-7181-4146-a6a2-639b01f18351`
  - OpenPlay PL 2025-26: 537 players, snapshot `6db9f288-5ae7-4694-97de-b88f236759e6`
- **Isolation and preservation:** before/after table counts compared. Changes only in import tables (`players` 50→2,100; `player_external_ids` 50→2,100; `player_season_stats` 140→2,190; `source_records` 240→51,607; `metric_observations` 1,128→10,500; `metric_evidence_sources` 1,128→213,483; `data_sources` 1→4; `metric_definitions` 10→22). Unchanged: auth, runs, assessments, candidates, watchlist. Existing 4 snapshots remain `active`; the 3 new ones are `staging`. Pre-import backup is in the session scratchpad.
- **Gap blocking eligibility (material):** staging persists only the coarse `position_group` (`GK/DEF/MID/FWD`). The exact OpenPlay label is not stored in the snapshot tables. The engine's peer pools are keyed by exact position, source and season, so exact-position pools cannot be formed from staging yet. Fixing this needs a persistence or schema change, which is outside this pass.
- **Not done:** targeted DOB verification (B2), identity review (B3), DMR/DML validation and provider counting-rule validation (B4). No DOB was verified, so no candidate or peer is eligible, and nothing is activated. The engine has no real-data activation path; activation needs separate code and owner approval.

## Staging import and activation

- **Not performed.** `REAL_DATA_DATABASE_URL` is not configured, and no staging database has been chosen. Writing real-data rows needs an explicit owner decision on the target database.
- **Not activated.** No snapshot is eligible under Gate B, and activation is not authorized.
- No paid inference; no provider research; no database write; no code changes in this pass.

## Prompt 23H-D status (2026-12-04)

**Gate B: still BLOCKED. Gate C: NOT APPROVED. Nothing activated.**

### Schema and persistence (done)

- `player_season_stats.exact_position` (nullable text) added in migration `0007_player_exact_position`. Applied to `wonderscout_dev` through `pnpm --filter @wonderscout/db migrate`. Migration count recorded: 8. The change is additive and backward compatible.
- Importer (`packages/db/src/ingestion/persist.ts`) writes the original OpenPlay label next to the coarse group. FPL stays null because its positions are already coarse.
- Backfill: the exact label was already stored as evidence in each OpenPlay `source-identity-context` record, so the backfill read from that evidence and did not re-decode raw files. It updated 474 rows in the single OpenPlay staging snapshot `6db9f288-5ae7-4694-97de-b88f236759e6`, inside one transaction that required exactly 474 updates. The 63 substitute-only rows have no position and stay null.
- Verified after backfill: 474 non-null labels, all in staging. Zero FPL or active rows have an exact position. Zero groups disagree with the importer's coarse group. Zero unmapped labels.
- Row counts after migration match the post-23H-C values: 4 active and 3 staging snapshots, 2,100 players, 2,190 `player_season_stats`, 51,607 `source_records`, 10,500 `metric_observations`, 213,483 `metric_evidence_sources`. The pre-migration count snapshot failed because of a script error, so preservation is verified against the documented 23H-C counts, not a same-session baseline.

### Exact-position populations (from the database, 2025-26 OpenPlay)

| Group | Players | ≥450 | ≥900 | ≥1,350 |
|---|---:|---:|---:|---:|
| GK | 39 | 29 | 25 | 22 |
| CB | 92 | 83 | 71 | 59 |
| FB | 71 | 59 | 54 | 46 |
| DMF (DMC only; DMR/DML excluded) | 46 | 44 | 42 | 33 |
| CMF | 41 | 37 | 34 | 29 |
| AMF | 46 | 40 | 36 | 27 |
| RWF | 39 | 35 | 27 | 18 |
| LWF | 37 | 31 | 25 | 18 |
| FW | 52 | 47 | 36 | 27 |

These match the 23H-B table except DMF, which excludes DMR (5) and DML (6) until validated. Eligible candidates and peers: **0**. No DOB is verified.

### Not done, with reasons

- **DOB verification (B2):** not performed. The owner requires authoritative club or league profiles, and cross-source agreement is not sufficient. Name matching across sources is itself unreviewed (B3), so a profile lookup would need per-player human confirmation. No age filter can be applied until DOBs are verified.
- **Identity review (B3):** not performed. 101 unmatched, 42 year-conflict and 10 name-difference cases still need human decisions.
- **Provider counting-rule validation (B4) and DMR/DML validation:** not performed. These need a reviewed validation sample and an owner decision. No additional provider research was done.
- **Guarded activation path:** not implemented in this pass. The engine has no real-data activation route, and no snapshot meets Gate B.
- **TD-31:** the unreviewed status enum is not added. The `unique_match` label remains, and no cross-season join is performed.

## Prompt 23H-E status (2026-12-04): partial

**Gate B: still BLOCKED. Gate C: NOT APPROVED. Nothing activated.**

- **DMF semantics:** DMC, DMR and DML all sit in the defensive-midfield band (mean x ≈ 50, same as DMC). The side convention matches the other wide labels (left ≈ y 73–83, right ≈ y 17–25). Source semantics support inclusion. DMR and DML are added to the DMF group in the pool definitions only once the owner accepts this. Not applied in this pass.
- **B4, provider counting rules** (recounted from the 2025-26 event and shot files, all 537 players):
  - `shots`: exact. Counts every shot row, including blocked and penalties.
  - `goals`: exact. Non-own-goal shot goals.
  - `big_chances`: exact. `is_big_chance` shots.
  - `assists`: exact. Assist-attributed non-own goals.
  - `dribbles`: exact, but the source counts all `TakeOn` attempts, including unsuccessful ones (13,511). Successful dribbles are a separate column (`dribbles_completed`). Owner decision needed on whether the IF input should be attempts.
  - `key_passes`: totals equal successful key-pass flags (6,914). 519 of 537 players match; 18 players differ by ±1 with net zero, which looks like provider attribution differences.
  - `through_balls`, `big_chances_created`: **not validated**. Their qualifiers are absent from the 2025-26 events file.
- **Role support on the validated metrics:** Inside Forward has all four inputs validated (`dribbles` as attempts). Advanced Playmaker has two of four validated (`key_passes`, `assists`), so it is not supported.
- **B2 DOB verification: not performed.** Test lookups did not yield authoritative DOBs. A Premier League profile URL returned 404 (the ID I guessed was wrong). The club profile for Dominik Szoboszlai states no date of birth. Search-result summaries are not verification. Eligibility needs a verified source that states the DOB.
- **B3 identity review: not performed.**
- **Scope:** 88 unique AMP/IF players at ≥900 minutes, within the 100-player cap.
- **Not done:** guarded activation implementation, TD-31 fix, TD-30 resolution, DMF mapping change in code.

## Prompt 23H-F status

- **TD-31 (resolved):** migration `0008_identity_unreviewed_status` adds `unreviewed_source_identity` to the identity check. Dev relabelled: fpl 1,513 and openplay 537 rows; synthetic 50 rows unchanged at `unique_match`. Identities stay unreviewed until B3.
- **Guarded activation (implemented, not used):** `packages/db/src/ingestion/activation.ts` refuses unless the permission has the `activation` scope and is bound to the snapshot manifest checksum, and the B3, B4 and methodology gates are recorded. No snapshot was activated: B2 and B3 are not complete.
- **DOB (B2, not verified):** Wikidata gives a birth-date lead for 46 of the 52 Inside Forward candidates. Six names (Harry Wilson, Mohamed Salah, Rayan, Matheus Cunha, Nicolás Domínguez, Kevin) match several Wikidata items and are unresolved. No DOB has been confirmed on an official profile, so the verified count is 0.
- **Inside Forward dribbles:** the catalog label is now "Dribble attempts". The source counts all take-on attempts, successful or not.
- **DMF:** the owner-approved mapping is DMC, DML and DMR. Recount pending verified DOB coverage; the current 46 covers DMC only.
- **Advanced Playmaker:** not changed. The `disabled` status also hides the role from synthetic data, so disabling it needs a separate decision.
- **Tests:** `wonderscout_test`: db 96/96 across 11 files; scouting-service 61/61 across 9 files. Migration count assertion updated to 9.
- **Blockers:** DOB verification against official profiles (B2), identity review (B3), and the owner decision on the Advanced Playmaker disable. Gate B and Gate C remain blocked.
