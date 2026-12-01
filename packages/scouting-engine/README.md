# @wonderscout/scouting-engine

Deterministic, pure-TypeScript scouting engine for WonderScout AI (Prompt 11). It takes pre-loaded player records and a query, and returns ranked candidates with traceable evidence, or typed abstentions. It has no database, ORM, network, clock or randomness dependency.

## Status

- Synthetic fixtures only. Provenance is the literal `'synthetic-fixture'`; any other provenance is rejected.
- Role weights are **PROVISIONAL**. They are not approved and must not drive real recommendations.
- The 900-minute floor is **provisional** (data contracts not approved).
- Engine is not gated by `enabledForRealData`. The next milestone must enforce Gate B before any real-data input.

## Scope

In scope: eligibility (verified DOB, age, season, position, minimum minutes), per-90 normalization, strict null handling, comparable peer groups, mid-rank percentiles, versioned role scoring for `advanced-playmaker` and `inside-forward`, ranking, evidence references, typed abstentions, reproducibility fingerprint, integration contract.

Out of scope (by spec): OpenPlay/FPL to `source_records` mapping, PostgreSQL/Drizzle/repositories, MCP/RAG/agent/API/frontend.

## Input shape

- `SourceId` is `openplay | fpl | synthetic`. Synthetic fixtures use `synthetic`; the engine itself enforces provenance `synthetic-fixture`.
- A metric is `{ value: number | null, source, sourceRecordId: string | null, nullReason?: string | null }`.
  - `value: null` means not observed. Its `nullReason` (when given) is carried into the abstention detail, for example `assists not observed (reason: not_recorded)`. It is never read as zero.
  - A non-null value with `sourceRecordId: null` is rejected as `invalid_metric_value`: every observed value must cite the source record it came from.
- A DOB is `verified` (ISO date plus evidence reference), `unverified_source_value` or `invalid` (no date, nullable evidence fields), or `missing`. Only a verified DOB is used for age or peer comparison.

## Pipeline

1. Validate query (season, evaluation date, age bounds 16..25 with min ≤ max, limit 3..5, minMinutes ≥ 0).
2. Validate roles (ScoutingConfigError on any violation). Resolve the role from the registry.
3. Run-level gates: role not registered, role disabled, season not supported.
4. Peer pools: same season, same modal position, same source, verified DOB, minutes ≥ floor, valid metric. No age filter on peers.
5. Per player, first failing gate wins:
   - `dob_unverified` / `dob_invalid` → abstention
   - age outside range → exclusion `age_out_of_range`
   - null/invalid minutes → abstention `invalid_minutes`
   - minutes below floor → exclusion `below_minimum_minutes`
   - metric null/invalid/source mismatch → abstention
   - comparable peers below 20 → abstention `peer_pool_below_minimum`
6. Rank by fitScore desc, minutes desc, playerId asc (code-point order). Truncate to `limit`.

## Formulas

- Per-90 count: `value × 90 / minutesPlayed`. Rates pass through unchanged.
- Null means "not observed", never zero. Zero is a real value and is included in distributions.
- Mid-rank percentile: `100 × (below + 0.5 × equal) / n`, rounded to 2 dp. Lower-is-better metrics are inverted. All-equal peers → 50.
- Role fit: `round2(Σ weight × percentile)`. Weights sum to 1.0.
- Completed age: 29 February birthdays complete on 1 March in non-leap years.

## Reproducibility

`inputFingerprint` is the SHA-256 of canonical JSON (recursively sorted keys) over `{query, role, players}`. Input order does not change the output. Changing any value or role version changes the fingerprint.

## Integration contract

`contract.ts` defines `EngineDataPort` (`loadPlayerRecords({snapshotId, season})`) and `toScoutingEngineResponse(snapshotId, run)`. The contract version is `1.0.0`. The database layer lives outside this package: `@wonderscout/scouting-service` adapts stored snapshots to `PlayerRecord`. The engine never imports PostgreSQL, Drizzle, or `@wonderscout/db`; `test/architecture.test.ts` enforces this.

## Commands

```
pnpm --filter @wonderscout/scouting-engine run typecheck
pnpm --filter @wonderscout/scouting-engine run build
pnpm --filter @wonderscout/scouting-engine run test
```
