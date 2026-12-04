# Prompt 23 — Real Data Integration & Gate B

Date: 2026-12-03. **Gate B: BLOCKED / NOT APPROVED. Gate C: NOT APPROVED.**

This change supplies source adapters and a permission-gated staging importer. It does **not** establish data rights, verify a source DOB, approve methodology, activate real-player scoring, or create a real-data snapshot. All database ingestion tests use fictional source-shaped inputs in `wonderscout_test`.

## Source permissions / B1

| Source | Evidence checked | Processing, database storage and private demonstration |
|---|---|---|
| FPL via Vaastav | [Repository LICENSE](https://github.com/vaastav/Fantasy-Premier-League/blob/master/LICENSE) distinguishes the software licence from data ownership. [Premier League terms](https://www.premierleague.com/en/terms-and-conditions), intellectual-property section, allow limited personal use but require prior written approval for other reuse, including creation of a database. The FPL-specific [terms page](https://fantasy.premierleague.com/help/terms) was not readable through the fetch tool. | **Unresolved:** no written approval or reviewed interpretation covering this application, its derived database, retention and private demonstration. Limited personal viewing/download permission is not treated as database permission. |
| OpenPlay `data-v0.1.0` | [Pinned release licence](https://github.com/nlbair/openplay/blob/data-v0.1.0/LICENSE) is CC-BY 4.0 for the owner's grant. It names WhoScored.com / Opta (Stats Perform) as the event-data source, whose terms are unverified. (Earlier text quoted the later `main` LICENSE in error.) Existing 08/09B findings remain applicable. | **Unresolved:** a grant/provenance review covering the upstream data and this exact processing, storage and demonstration scope is missing. |

**B1 stays open.** This is an evidence register, not a legal clearance. No rights-holder contact was sent. No additional real raw data was downloaded, copied into PostgreSQL, committed or redistributed. Existing local files were left in place; checksum checks do not authorize their future processing or retention. No new data provider was introduced. Understat-derived enrichment is not introduced or authorized.

To close B1, supply a dated rights decision identifying the rights holder/reviewer and evidence document, permitted files/releases and checksums, allowed processing/storage, retention conditions, attribution and private demonstration scope. Public display/distribution needs its own Gate C decision.

## Reused evidence and integrity

Reused Prompt 07–09B reports and the existing ignored `out/{audit,openplay-audit,tactical-role-audit,finalize-contracts-audit}.json`. No feasibility audit was rerun. All **12** FPL files match `data/raw/MANIFEST.json`; all **10** input SHA-256 values in `finalize-contracts-audit.json` match the files currently on disk, including the two event files and qualifier dictionary. Those event files were hashed, not ingested or re-audited. The existing OpenPlay audit records 24 release assets verified without mismatch; this change does not claim to have freshly reverified all 24.

`manifests/` pins the two FPL season imports and OpenPlay historical import to those original audited hashes and current byte sizes. FPL snapshot version labels identify the local audited bundle, **not a fabricated upstream Git commit**. Five original FPL manifest entries have incomplete commit-date metadata; checksums, rather than those dates, pin the bytes.

## Population, identity and DOB

Counts below are **reused audit observations**, not newly approved eligibility results.

| Item | 2025/26 | 2026/27 |
|---|---:|---:|
| FPL roster rows | 841 | 672 |
| FPL gameweek rows, before deduplication | 29,757 | 6,562 |
| Completed gameweeks / assumed season length | 38 / 38 | 10 / 38 |
| Data as of | 2026-05-24 | 2026-11-08 |
| FPL DOB missing / invalid | 19 / 0 | 14 / 0 |
| Source DOB present, **unverified** | 822 | 658 |
| Real-player DOBs verified by this change | **0** | **0** |
| OpenPlay PL player population | 537 | Unavailable |

- FPL history joins must use `code`, never the season-local `id`: 667 reused current-season IDs refer to a different prior-season code. There are 482 shared codes, 190 current-only and 359 prior-only codes.
- Across the 482 codes, 470 DOB values agree, 12 are missing on one side, and none conflict. Agreement between two exports of the same source **does not independently verify DOB**.
- Ten cross-season name differences remain unreviewed: eight have equal DOB values and two have a missing DOB on one side. No history is attached by this change.
- Proposed normalized-name matching gives 436 / 537 OpenPlay-to-FPL matches, zero ambiguous names in that audit and 101 unmatched. Fourteen OpenPlay players have multiple teams. Name uniqueness and team agreement are supporting evidence, not approved identity review.
- Of 138 default-band historical matches, 42 fail the proposed birth-year tolerance and 96 pass. OpenPlay `birth_year_est` verifies neither identity nor DOB. B2/B3 remain open.
- Import identities remain isolated by source and season; FPL external IDs retain `code`. This conservative staging policy intentionally defers canonical cross-source/cross-season joins until reviewed mappings exist. Existing player rows, names and verified DOB evidence are never overwritten.

## Role coverage and methodology

| Historical role | Required OpenPlay metrics | Existing provisional weights | Audited role-wide peers at 900 min | Provisional candidates after 09B filters, age 18–23 | Gate B eligible |
|---|---|---|---:|---:|---:|
| Advanced Playmaker | key passes, big chances created, assists, through balls | .30 / .25 / .20 / .25 | 71 | 10 | **0 approved** |
| Inside Forward | shots, goals, big chances, dribbles | .25 / .25 / .25 / .25 | 52 | 4 | **0 approved** |

Both sets of role inputs are present and had zero nulls on the audited played role rows. However, counting-rule semantics and tactical-label validity have not been independently accepted. The 900-minute floor, minimum 20 peers and weights remain provisional; this change neither changes nor approves them. OpenPlay's expanded minutes are about 12.5% above FPL minutes in the matched audit population; providers are never mixed for per-90 arithmetic or assists.

**Important audit-to-engine gap:** the audit's 71/52 totals combine the role's allowed position labels. `buildPeerPools` in the existing engine uses each **exact position, source and season**, valid metrics, and **verified DOBs for peers as well as candidates**. The broad totals therefore do not prove a 20-player pool for each engine position/metric. No DOBs are verified here, so no real-player pool or score is authorized. Reconcile the reviewed exact-position populations against the unchanged engine before Gate B acceptance; do not relax its population rules to reproduce broad audit totals.

2026/27 remains **discovery-only**, with no tactical scoring or tactical peer group. The pinned snapshot is 10 gameweeks old as of 8 November; it must not be presented as current or complete. The old audit's 237-minute pro-rata threshold uses `ceil(900 × 10 / 38)` and gives 70 provisional default-band discoveries, versus four at the absolute 900-minute threshold. These remain audit counts based on unverified source DOBs, not eligible results. No pro-rata threshold is newly activated; the adapters emit neither ages, percentiles nor fit scores.

## Implemented staging path

- FPL: deduplicate by `(element, GW, fixture)`; keep genuine double gameweeks; reject conflicting duplicates and unknown identities; use `code`; independently reconcile deduplicated minutes/goals/assists against roster totals. Null/invalid numeric facts are rejected, never converted into zero.
- OpenPlay: PL 2025/26 player-match rows only; deduplicate `(competition, season, match, player)`; reject conflicts; sum played rows; a null required metric on any played row makes the aggregate unobserved. Select the minutes-weighted non-Sub position with a stable alphabetical tie break and retain all source team IDs. Team IDs are provenance, not unreviewed canonical club joins.
- Event-level ingestion is excluded: event duplicate keys (27/25 in the old seasons) are not needed for the existing player-match metrics and are not silently deduplicated or substituted.
- Both adapters retain stable row locators and fingerprints of the complete decoded source rows, including columns unused for scoring. Per-fixture dates and OpenPlay calendar membership must match the snapshot. Missing identifiers are rejected; large integer identifiers are preserved as exact digit strings and row fingerprints use DuckDB serialization before JavaScript conversion. File hashes, release/as-of metadata, permission scope and adapter content hash are stored with the snapshot. Metrics remain in separate `fpl` / `openplay` namespaces and original match-level evidence is retained through lineage pointers, not full raw rows.
- Import metadata, source identities, snapshot, facts, observations and lineage in one transaction. Advisory locking plus the existing natural key serializes reimports; differing prepared content under the same manifest is rejected. A failed write rolls everything back. No schema migration is needed.
- Every imported snapshot stays **staging**. The engine's synthetic provenance contract and the shared service/catalog/MCP boundaries remain intact. API, workflow and UI continue using the established synthetic-data journey. A fixture integration test verifies refusal even if a generic repository transition is invoked manually on fictional data.

### Operator usage after a real rights decision

Build existing workspace packages, then run the script with the appropriate pinned manifest and original local source root:

```bash
node spikes/data-feasibility/scripts/prepare_snapshot.mjs \
  --manifest docs/data/manifests/fpl-2025-26.json \
  --root spikes/data-feasibility/data/raw/2025-26 \
  --permission /private/path/to/actual-rights-review.json
```

The permission file must contain `source`, `manifestChecksum` (from the internal `packages/db/dist/ingestion/index.js` helper after build), `reviewer`, `reviewedAt` (`YYYY-MM-DD`), `evidenceRef` and `scopes`. It is an operator record pointing to actual reviewed evidence; inventing a receipt cannot establish rights. Scopes must be an array of exact tokens. Dry-run requires `processing` and `temporary_storage`: only checksum-verified buffers are materialized into private temporary files for DuckDB, then removed in `finally`. Persistence additionally requires `storage`. Private demonstration is its own scope (`private_demonstration`), and no demonstration path is enabled by this script. Do not commit private review documents or fill placeholders to bypass B1.

Only after B1 clearance, an additive **staging-only** write also requires `--write --database-name <explicit-name>` and `REAL_DATA_DATABASE_URL` set securely. The configured and connected database names must both match that explicit name. No default `DATABASE_URL` is consumed, no schema is reset, and no activation option exists. No real invocation was performed in Prompt 23. Low-level adapters/importers are trusted internal modules, excluded from the public database exports; the supported operator boundary verifies the exact bytes before decoding. Decoder integration tests run separately with `npm test` in `spikes/data-feasibility` after workspace build; root database tests do not require the excluded spike dependency. Existing pinned DuckDB dependencies are restored with `npm ci --ignore-scripts --no-audit --no-fund` in the audit spike when absent; no dependency versions changed.

## Gate B acceptance matrix

| Requirement | Status | Evidence / precise remaining action |
|---|---|---|
| B1: permitted processing, storage, retention and private demo | **BLOCKED** | Obtain actual upstream rights decision for both sources and intended scopes; repository availability is insufficient. |
| Pinned source manifests / checksum integrity | **PASS (bytes only)** | 12 FPL manifest matches and all 10 old final-audit input hashes match. Three import manifests prepared locally without raw data. |
| Season/as-of and current-season restrictions | **PASS (engineering); data limited** | Pinned dates, decoder date validation, FPL discovery-only 2026/27, no OpenPlay current-season import. Snapshot remains stale/incomplete by design. |
| B2: verified DOB provenance | **BLOCKED** | No independently reviewed real DOBs; validate candidates **and peers**, with reviewed evidence refs. Never infer from estimated year. |
| B3: reviewed identity, names and transfers | **BLOCKED** | Review 101 unmatched, 42 proposed-year conflicts and ten cross-season name differences; supply canonical crosswalk and club/transfer reconciliation. Staging source-season isolation prevents silent joins. |
| B4: metric semantics and role-label validation | **BLOCKED** | Provider counting rules and a reviewed validation sample remain absent. Existing names and non-null columns are not semantic validation. |
| Weights, minimum minutes and peer definition | **BLOCKED** | Owner/methodology acceptance needed; establish exact-position, verified-DOB engine pools instead of substituting broad 71/52 totals. |
| Deterministic aggregation, nulls and deduplication | **PASS on fixtures** | Source adapters, FPL total reconciliation, CSV and Parquet decoder tests. Real-file decoding/import intentionally not performed while B1 is open. |
| Atomic import, idempotency and snapshot isolation | **PASS on fixtures** | Database rollback/concurrency/reimport tests plus catalog/scoring boundary test. No real snapshot ID exists. |
| Engine/MCP/workflow/API/UI regression | **PASS** | Final `pnpm verify` exit 0: typecheck, build, 765 tests across ten packages, zero skips. All AI regression uses ScriptedModel/offline fixtures. |
| Explicit Gate B owner acceptance before activation | **NOT GIVEN** | Prompt 23 requests preparation; it explicitly forbids activation before separate approval. |

**Real-data snapshot IDs:** none created. **Real-player scoring activated:** no. **Additional paid inference:** zero. **Development target:** verified `wonderscout_dev`; automated tests explicitly target `wonderscout_test` only.

## Gate C remains separate

No approval for public player-data display, raw or derived dataset distribution, public hosting of source records, or public API access follows from this work. Gate C additionally needs the upstream public-use/redistribution/storage scope, required attribution and notices, and the existing security/release checks. Even future private Gate B acceptance will not close Gate C.

## Verification

- Final `pnpm verify`: **exit 0**, typecheck and build passed, **765/765 tests**, ten packages, **zero skips**. Package counts: db 91, rag 54, engine 114, shared 20, web 143, service 61, MCP 39, workflow 94, API 96, compatibility spike 53.
- Separately installed, pinned DuckDB spike: `npm test` **7/7**, zero skips. Includes real CSV/Parquet decoding of fictional fixtures, full-row duplicate conflicts, out-of-season dates, source replacement isolation, error privacy, null-ID refusal and exact large integer identity preservation. Root tests do not require this excluded spike dependency.
- Independent review: all Important findings addressed and rechecked. Extra database cases cover concurrent caller mutation, incompatible metric methodology rollback, and distinct FPL/OpenPlay minutes with null-versus-zero observations.
- Preservation: hashes of **13 development core tables unchanged**, including snapshots, runs, candidates, assessments, watchlist and citation lineage. Development inventory remains **4 snapshots / 12 runs / 10 assessments**. The four pre-existing Qdrant collections retain their point counts and configuration; the main collection remains **235 points**. No production reindex or version migration occurred.
- All new automated database tests use `wonderscout_test`. The unchanged API insufficient-coverage test additionally creates and drops its own guarded `wonderscout_coverage_*_test` database as before. No development schema reset, migration or import occurred.
- Existing unrelated browser evidence from Prompts 20–22 is reused because no browser implementation changed. All new test data is fictional. Zero paid inference; no live-model suite was run.
- Owner request for this review (2026-12-04): commit, push and open a PR against `main` once independent review passes. No merge and no Prompt 24 work. Gate B and Gate C remain blocked; the independent review is recorded in `docs/TECHNICAL_DEBT.md` (TD-31, TD-32 non-blocking).
