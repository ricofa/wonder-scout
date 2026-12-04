# Prompt 24C: discovery-based AI assessment

Date: 2026-12-04. Branch `feat/prompt-24-real-data-assessment`. Database for tests: `wonderscout_test`.

## 1. Scope delivered

| Area | What changed |
|---|---|
| DB | Migration `0011_discovery_runs`: `scouting_runs.run_type` (`tactical` default, `discovery`), `role_id` nullable, invariant `scouting_runs_type_role_invariant`, trigger refusing a non-null fit score on a discovery run. Migration count 12. |
| Service | `persistDiscoveryRun`: one new discovery run per call, `roleId: null`, `fitScore: null`, position and minutes evidence in `coverage`. Watchlist refuses discovery runs (`discovery_run_not_saveable`, 409). |
| Agent | `DISCOVERY_INSTRUCTIONS`, `buildDiscoveryAgentPrompt`, `AssessmentKind`. Retries disabled: `maxAttempts: 1`, `shouldRetry: () => false`. |
| Workflow | `runDiscoveryAssessment`: request parse, principal, orphan recovery, discovery run, claim, lease, Agent, validation, owner-checked storage. Tactical path unchanged in behaviour. |
| Shared | `DiscoveryAssessmentRequestSchema`. Read-only numeric re-check for stored assessments (`checkStoredAssessment`). `RunSummary.roleId` nullable. |
| MCP | Read capability `assessment` through `WONDERSCOUT_MCP_READ_CAPABILITY`. |
| API | `POST /api/scouting/discovery/assessments`: 401 without session, 400 for invalid body, 503 when no runner is configured (`discovery_assessment_disabled`). Synchronous, no idempotency key. |
| UI | `features/discovery/DiscoveryPanel.tsx`: brief field and "Run AI assessment" button. One POST per click, no automatic retry. Result shows stored summary or abstention reasons. Null-safe `roleId` in Discover, History and Run pages. |

## 2. Design decisions

- **Candidate cap: 5 per discovery run.** The Agent's tool-call limit (`MAX_TOOL_CALLS_PER_RUN = 5`) allows one `get_player_stats` call per candidate. The first assessment attempt with every candidate hit `tool_call_limit_exceeded`. Discovery now sorts candidates by rank and assesses the first 5. Every candidate stays stored with its evidence. Only the first 5 get an Agent description. This is a scope decision: raising the limit would change the Agent contract, so it was not changed here.
- **No automatic retries.** `retries.maxAttempts: 1` and `shouldRetry: () => false` on the Agent. A structured-output failure abstains; it does not make a second paid call. Covered by a test that asserts the answer step runs once.
- **No idempotency key on discovery.** Each accepted call creates a new run. The strict request schema rejects `idempotencyKey`.
- **Synthetic scoring unchanged.** Tactical scoring, the role engine and Gate C are not touched. Tactical scoring stays blocked on real data.

## 3. Verification

Workspace regression, `pnpm run build`, `pnpm typecheck`, `pnpm test` (live configs excluded), against `wonderscout_test`. Exit code 0.

| Package | Test files | Tests |
|---|---|---|
| db | 14 | 115 pass |
| rag | 7 | 54 pass |
| scouting-engine | 11 | 119 pass |
| shared | 3 | 25 pass |
| scouting-service | 12 | 90 pass |
| mcp-server | 3 | 39 pass |
| scouting-workflow | 11 | 151 pass |
| apps/api | 15 | 113 pass |
| apps/web | 25 | 153 pass |
| spikes/anvia-compat | 11 | 53 pass |

Typecheck: no errors in any package.

Targeted suites added or changed in this prompt:

- `packages/db/test/discovery-runs.test.ts`: 6 cases (invariants, fit-score trigger, watchlist refusal).
- `packages/scouting-workflow/test/discovery-assessment.test.ts`: 6 cases, ScriptedModel only (validated discovery with null roles and fit scores; prompt without role; no automatic retry; mismatch abstains; digits in a summary refused; unknown family gives `request_invalid` with zero model calls).
- `apps/api/test/discovery-assessment.test.ts`: 3 cases, fake runner (401 without session; invalid body and forbidden key rejected before any run; signed-in principal reaches the runner).
- `apps/web/src/features/discovery/DiscoveryPanel.test.tsx`: 4 cases, fake fetch (assessment runs only on click, sends brief; button disabled without a position; 503 message with exactly one POST).

## 4. Not done

- **Live inference: NOT RUN.** The gateway does not publish per-token prices, so the USD 1 budget cannot be enforced. Live runs (max 3, `deepseek-v4.1-flash`) need an owner decision on how to bound cost before any paid call.
- **Tactical refused on real provider data in the workflow suite: not written.** It needs activation and identity fixtures (see `scouting-service/test/real-discovery.test.ts`).
- **API and UI real-data checks: NOT RUN.** No authenticated dev session. No accounts were created and no credentials were guessed.
- Open from 24B, unchanged: Patrick Dorgu's family (FB in the 23I-F table, DMF by exact label `DML`); Lucas Bergvall's DOB is inferred from the profile age.
- Gate C remains blocked. No merge.
