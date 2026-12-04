# Prompt 23 Real Data Integration Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans task by task. The owner requested direct execution; implement inline and request a final independent review.

**Goal:** Prepare permission-gated, deterministic FPL/OpenPlay ingestion and a truthful Gate B acceptance matrix without activating real-player scoring.

**Architecture:** Reuse the database repositories and snapshot state machine. New pure source adapters prepare season-scoped facts and lineage; an atomic importer stores only staging snapshots after checksum-bound processing/storage permission review. Existing synthetic-only engine, MCP, workflow, API and UI guards stay in force. Reuse 07–09B aggregates and validate their file hashes instead of rerunning audits.

**Tech Stack:** Existing TypeScript, PostgreSQL/Drizzle, Vitest; existing DuckDB spike for operator-side CSV/Parquet decoding. No dependency changes.

**Spec:** Owner's Prompt 23 in this conversation; `docs/TDD_WonderScout_AI_Final_v1.0.md` §3, §4 and Gate B/C; `docs/spikes/data-contracts-provisional.md`.

## Global Constraints

- Zero paid inference; ScriptedModel/offline regression only.
- Automated tests use exactly `wonderscout_test`; preserve development data and user processes.
- No raw third-party datasets committed; no real data read into ingestion or retained without documented permission.
- No real-player scoring activation before explicit Gate B approval; no role/weight/threshold changes.
- Preserve synthetic fixtures, historical results/citations and all Qdrant versions.
- Owner update: do not commit, push or create a PR. Leave verified changes local; do not merge or start Prompt 24.

## Review Focus

- Matching filenames with changed bytes must fail checksum validation before parsing or writing.
- Identical and conflicting duplicates must respectively deduplicate and reject without double-counting.
- Unverified DOBs, ambiguous identities and differing source minutes must never become verified or mixed.
- Reimport/concurrent import and partial database failures must not duplicate facts or leave partial snapshots.
- Staging real-source snapshots must remain invisible to normal synthetic scouting and catalog paths.

### Task 1: Source contracts and deterministic adapters

**Files:** Create `packages/db/src/ingestion/{contracts,adapters}.ts`, `packages/db/test/ingestion-adapters.test.ts`.

**Interfaces:** `verifySourceFiles(manifest, files)` validates in-memory file bytes; `prepareFpl(manifest, players, gameweeks)` and `prepareOpenPlay(manifest, matches)` produce a `PreparedImport` with stable keys, source lineage and content hash. `requireSourcePermission` binds processing/storage review to source/version/file checksums; private demonstration remains a separate scope.

- [x] Write failing fixture tests for checksum substitution, absent scopes, season mismatch, FPL stable code and double gameweeks, exact/conflicting duplicates, zero/null metrics, OpenPlay modal position/transfers and separate minutes.
- [x] Run tests and confirm expected failure; implement minimal adapters; run affected tests to green.

### Task 2: Atomic staging ingestion

**Files:** Create `packages/db/src/ingestion/persist.ts`, export ingestion from `packages/db/src/index.ts`; create `packages/db/test/ingestion.test.ts`.

**Interfaces:** `ingestPreparedSnapshot(db, prepared, permission)` writes one staging snapshot with namespaced metrics and original source-row citations, never activates it and never verifies a DOB. Source-scoped/season-scoped identities remain separate until reviewed crosswalk approval exists.

- [x] Write failing tests for denied permission/no writes, complete lineage, repeated/concurrent import, rollback, separate source/season snapshots and preservation of existing verified identities.
- [x] Implement using existing repositories inside one transaction; do not update pre-existing historical metadata.
- [x] Run database integration tests on `wonderscout_test`; run service boundary tests proving staging/real snapshots cannot be scouted.

### Task 3: Operator preparation and Gate B evidence

**Files:** Create `spikes/data-feasibility/scripts/prepare_snapshot.mjs`, `docs/data/prompt-23-gate-b.md`; update `docs/TECHNICAL_DEBT.md` with current blockers and evidence.

**Interfaces:** Operator entry point requires a permission-review file before decoding any source rows, uses existing DuckDB to decode pinned files, verifies checksums, then invokes adapters/importer. Dry-run is the default; actual persistence requires an explicit database target. Never calls inference or snapshot activation.

- [x] Verify operator refusal without permission before data/database access with a process test or direct deterministic check.
- [x] Validate existing manifest/audit hashes and reuse existing season/identity/DOB/coverage counts; inspect only gaps/inconsistencies.
- [x] Record permission sources, exact unresolved B1/B2/B3/B4/methodology requirements, provisional versus truly eligible counts, no real snapshot IDs if blocked, and independent Gate C restrictions.

### Task 4: Closure verification and local handoff

**Files:** Final report and evidence entries only, plus any scoped fixes found by review.

- [x] Run affected tests and relevant ScriptedModel integration checks; reuse valid unrelated browser evidence.
- [x] Run one final `pnpm verify` with named test variables and strict Qdrant checks; inspect failures and skips.
- [x] Confirm development inventory and Qdrant collection/version preservation, no raw data/secrets in diff.
- [x] Perform independent whole-branch review; fix significant findings and rerun affected checks.
- [x] Honor the owner's latest instruction: no commit, push or PR; retain local changes and explicitly report Gate B blockers.
