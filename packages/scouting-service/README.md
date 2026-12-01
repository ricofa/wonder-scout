# @wonderscout/scouting-service

Integration layer between the PostgreSQL + Drizzle data foundation (`@wonderscout/db`) and the deterministic scouting engine (`@wonderscout/scouting-engine`). It loads one validated **synthetic** snapshot, runs the engine, and persists the run with its evidence.

**Status:** prompt 12 (database + engine integration). Synthetic fixtures only. No real FPL or OpenPlay ingestion or output. No MCP, RAG, agent, API or frontend.

## Integration flow

```
runScouting(db, request, { roles? })
 1. validate request           season supported, idempotency key non-empty
 2. load snapshot              findSnapshotById                         -> snapshot_not_found
 3. snapshot active            assertSnapshotActive                     -> snapshot_not_active
 4. source synthetic           assertSyntheticSource (rights + URI)     -> real_data_blocked
 5. season matches snapshot    findSeasonByCode vs snapshot.seasonId    -> season_mismatch
 6. idempotency                same key + same request -> stored run; different request -> idempotency_conflict
 7. load rows                  loadSnapshotInputs (read-only repositories)
 8. map to engine input        mapSnapshotToPlayerRecords (pure)       -> snapshot_inconsistent / real_data_blocked
 9. evaluate                   evaluateScouting (pure engine, EngineDataPort adapter)
10. persist                    createRun -> addCandidates -> completeRun (failRun on a persistence error)
```

Every boundary check runs before anything is written. A rejected snapshot, real-data input, or engine input error leaves no run behind.

## Mapping rules (`src/mapping.ts`)

- **Identity:** the player id is the canonical `players.id`. Ties in ranking are broken by it in the engine.
- **Position:** read from the `synthetic-positions` source record (`sourceRowKey = position:<playerId>:<season>`). The stored `rawValue` is the modal position label (for example `AMC`), not a tactical role.
- **Minutes:** `player_season_stats.minutes`. Must equal the `minutes` observation. Its source record becomes `minutes.sourceRecordId`.
- **Metrics:** each `metric_observations` row maps to a `MetricInput`. An observed value cites exactly one source record. An unobserved value keeps its `nullReason` and no record. Multi-source metrics are rejected.
- **DOB:** a verified DOB keeps its evidence reference (`players.dob_source_ref`). Any other status carries no date, so the engine abstains and never infers an age.
- **Namespace:** only the `synthetic-fixture` metric namespace is accepted. Anything else is `real_data_blocked`.

## Persisted run

| Column | Content |
| --- | --- |
| `snapshot_id` | Snapshot the run read |
| `scorer_version` | `scouting-engine@<ENGINE_VERSION>+contract@<ENGINE_CONTRACT_VERSION>` |
| `kb_version` | `<roleId>@<roleVersion>` for every role in the registry used, sorted and joined with `;` |
| `filters` | `{ ageMin, ageMax, minMinutes, limit }` |
| `evaluation_date` | Supplied by the caller. The service never reads the clock. |
| `scouting_outcome` | `candidates_found`, `insufficient_evidence` or `role_not_supported` (mapped from the engine outcome `recommended`, `insufficient_evidence`, `role_not_supported`) |
| `result` | Engine contract response, plus `kbVersion` and the metric definitions (id, key, version, unit, formula, calculation version) |

Candidates store `fit_score` as an integer: the engine's 2-decimal fit score is rounded to the nearest integer. The exact value is kept in `coverage.fitScoreExact`. `coverage` also holds the position, minutes, age, peer counts per metric, and the position, minutes and DOB evidence references. `evidence` is the engine's `EvidenceRef[]`, and every `sourceRecordId` in it belongs to the snapshot.

## Errors

All boundary failures are `ScoutingServiceError` with a stable `code`: `request_invalid`, `role_config_invalid`, `snapshot_not_found`, `snapshot_not_active`, `real_data_blocked`, `snapshot_inconsistent`, `season_mismatch`, `idempotency_conflict`. Engine input errors (`ScoutingInputError`, `ScoutingConfigError`) propagate unchanged.

## Testing

Integration tests run against a dedicated database whose name ends with `_test`. The global setup drops and recreates its schema. Any other name is refused.

```
export TEST_DATABASE_URL=postgres://.../wonderscout_test
pnpm --filter @wonderscout/scouting-service run test
```

Fixtures (`test/fixtures/synthetic-snapshot.ts`) are deterministic and clearly fictional: about 40 AMC and 40 FWL players with verified DOB for about 90%, minutes mostly 1000 to 3000, one stats and one position source record per player, and one observation per metric.

## Limitations

- Position is read from a `synthetic-positions` source record. The `position_group` column (GK, DEF, MID, FWD) is too coarse for AMC or FWL, so it is not used for eligibility.
- The engine accepts one source record per value. Multi-source metrics are rejected, not merged.
- `fit_score` is an integer by schema. Rounding loses precision, so the exact value is kept in `coverage`.
- The seeded metric keys (`goals_per90`, `pass_completion`, and so on) are not role metrics. The fixture uses role-compatible synthetic keys in its own namespace; the seed is unchanged.
- The 900-minute floor and all role weights are provisional. They are versioned in the role definitions, not approved.
- The engine does not check `enabledForRealData`. Real-data blocking is enforced here, at the service boundary.
- Strict U23 is a query parameter (`ageMax`), not a rule the service enforces.

## Commands

```
pnpm --filter @wonderscout/scouting-service run typecheck
pnpm --filter @wonderscout/scouting-service run build
pnpm --filter @wonderscout/scouting-service run test
```
