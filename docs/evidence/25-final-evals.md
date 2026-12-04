# Prompt 25: final evals and demo readiness

Date: 2026-12-04. Branch `feat/prompt-25-final-evals`. Snapshot `6db9f288-5ae7-4694-97de-b88f236759e6` (approved, 23-player population, capabilities `discovery`, `assessment`). Dev database at 12 migrations.

**Status: NOT CLOSED for real-data assessment quality.** The live assessment in 25C was validated, but the Eval found two real defects (section 5). The root regression is recorded in section 3.

## 1. Changes

| Area | Change |
|---|---|
| MCP provenance (25B) | Provider season totals cite the player's complete set of owned match rows (23I-J rule). `aggregate` carries `sourceRecordIds`, `matchRowCount`, `aggregationPolicy`. Partial, foreign and missing citations are refused. Population binding and capability guards unchanged. |
| Observability (25B) | Span status follows the business outcome. Workflow span is OK for completed, abstained, rejected and in-progress, and ERROR only for technical failure or thrown errors. `workflow.business_outcome` records the outcome. |
| Full capture (25B) | `ANVIA_LENS_CAPTURE_MODE` is read by the API and the Eval runners. Redaction stays on in both modes. |
| Structured-output diagnostics (25C) | New `output-diagnostics.ts`. A failed Agent output now records: phase, finish reason, output tokens, schema issue paths and codes only, and tool outcomes (`get_player_stats:ok=N`, error codes from a fixed list, `outside_candidates=N`). A `scouting.agent_output` ERROR span is written. Success path adds usage and finish attributes to `scouting.agent_finish`. Full capture adds a redacted 2000-character output preview. Safe mode records no output text. The persisted reason keeps code `agent_output_invalid` and appends the description. |
| Prompt contract (25C) | Both Agent instruction blocks now state the size limits the validator enforces: at most 5 candidates, 12 claims, 10 limitations, 10 methodology refs; summary and each limitation at most 400 characters; limitations without digits. Grounding rules unchanged. |
| Earlier (25 part 1) | Migration `0011_discovery_runs`. `redactForCapture`. Discovery runner passes the `assessment` read capability. |

Known limitation: a replayed stored `rejected` assessment reports `abstained`, because the stored row does not record a validator refusal.

## 2. Identity investigation (25C step 1)

Question: why `player_not_found` for rank-1 candidate `0b1fc4a2-9b3a-4152-a09d-bdbc85ee8f48`?

- Discovery stores the canonical ID in `scouting_candidates`. The run row, candidate row and MCP connector all resolve the same five IDs in snapshot `6db9f288…` (probe run this session, all five `ok`).
- The same candidate failed in two live runs (`6b4baf64…` and `593a280e…`), while the other four candidates succeeded in both.
- Tool arguments are not stored (only tool counts), and Lens read endpoints return 404, so the exact argument the model sent cannot be read.

Conclusion: **not confirmed.** The evidence points to a model-generated ID that differs from the canonical UUID (transcription), since the ID is correct in the database and resolves through the connector. Stale identity and cross-snapshot identity are ruled out by the snapshot check and the connector probe. Whether the model copied the ID wrongly is unconfirmed until a run records tool arguments. A deterministic ID-correction fix was not added: it would change Agent tool behaviour and needs a ScriptedModel test and owner approval for a verifying paid run. The new `outside_candidates` diagnostic will show this in future runs.

## 3. Deterministic and regression results

### Offline and build checks

| Check | Result |
|---|---|
| `pnpm run build` | PASS (exit 0) |
| `pnpm typecheck` | PASS (exit 0) |
| scouting-workflow (`npx vitest run`) | PASS 168/168 (158 earlier + 8 diagnostics unit + 2 full/safe capture workflow tests) |
| spikes/anvia-compat Evals (deterministic, offline, ScriptedModel) | PASS 4/4 |

### Root workspace regression (`pnpm test`)

`pnpm test` (`pnpm -r --workspace-concurrency=1 run test`), run on this branch: **exit 0, all packages pass.**

| Package | Result |
|---|---|
| db | PASS 115/115 (14 files) |
| rag | PASS 54/54 (7 files) |
| scouting-engine | PASS 119/119 (11 files) |
| shared | PASS 25/25 (3 files) |
| apps/web | PASS 153/153 (25 files) |
| scouting-service | PASS 95/95 (13 files) |
| scouting-workflow | PASS 168/168 (13 files) |
| mcp-server | PASS 39/39 (3 files) |
| apps/api | PASS 114/114 (15 files) |
| spikes/anvia-compat | PASS 53/53 (11 files) |

Earlier the same root run failed in scouting-service (`real-discovery.test.ts`, 2 tests, `snapshot_inconsistent`) and in apps/web (5 s timeouts). In this run neither reproduced. The `snapshot_inconsistent` failure is intermittent and its cause is **not isolated**; it is recorded as an open item. Do not count the green root run as proof that it is fixed.

## 4. Live assessment and Eval (25C step 4)

### Paid calls

| Call | Model | Result | Paid |
|---|---|---|---|
| Run `593a280e-3c89-435d-a2d2-322aef206702` (discovery assessment, production path, no retries) | `deepseek-v4.1-flash` | **validated**, 5 tool calls (within cap), 25.7 s, trace `0ec9dfc9d1d979ffb40065e24f1d70d6`. Output has 4 candidates (ranks 2–5). | 1 run |
| Luna 6 semantic judge, first attempt | `gpt-6-luna` | Not scorable. Gateway HTTP 400: the model rejects `temperature: 0`. | Rejected request |
| Luna 6 diagnostic probes | `gpt-6-luna` | With no temperature and a 16-token budget, finish `length` with empty text: reasoning consumed the budget. | Small calls |
| Luna 6 semantic judge, final attempt (one judgement) | `gpt-6-luna` | Scorable reply covering all 4 candidates. Result: semantic FAIL (section 5). | 1 call |

Earlier failed run `6b4baf64-baf3-4870-acb4-eca4f1f43705` (25B, technical failure, `agent_output_invalid`) is historical and was not modified. Trace `3affa5c9c415f1613f08f363edfb6305`.

Cost: unpriced. The gateway publishes no per-token prices. Token counts for the validated run are in its trace, which Lens read endpoints do not return (404), so they are not reported here.

### Deterministic checks on run 593a280e

| Check | Result |
|---|---|
| status validated | PASS |
| tool calls within cap (≤5) | PASS |
| snapshot matches run | PASS |
| candidates within run's candidate set | PASS |
| **candidate coverage: all five** | **FAIL (4/5).** Rank-1 `0b1fc4a2…` omitted; the model reported `player_not_found` for it (section 2). Recorded as an eval failure. |
| summaries contain no digit | PASS |
| limitations contain no digit (engine-derived ages sentence excluded) | PASS |
| methodology reference present | PASS |
| claims match `get_player_stats` observed values (requested with `metricKeys`) | PASS (all 4 `minutes` claims match: 2602, 1965, 3824, 1901 on the four candidates) |

Deterministic result: **FAIL** (coverage). The validator passed the output; the Eval failed it on coverage.

### Luna 6 semantic judgement (one call, valid response only)

- Summaries: the judge marked all 4 candidates inconsistent. The summary says the minutes are "observed from event-derived rows". The tool's own `aggregate.aggregationPolicy` reads "sum deduplicated match rows". **Real defect: the Agent described the aggregation method with wording the tool does not support.** The validator has no rule for this wording and let it through.
- Limitations: the judge marked them inaccurate because the age-range sentence ("The engine recorded ages from 20 to 23…") is not in any tool result. That sentence is appended by the engine's `derivedLimitations`, not by the model. **Judge scope disagreement, not a model error.** The judge did not see the engine's derived source. It is recorded as a limitation of the judge packet.
- Semantic result: **FAIL**. Unscorable: none.

## 5. Findings and gaps

1. **Candidate coverage 4/5 (real, eval failure).** The Agent did not reach rank-1 because of the identity question in section 2. Not fixed by a deterministic change; the fix needs owner approval and a verifying paid run.
2. **Aggregation wording (real, semantic failure).** The Agent wrote "event-derived rows" where the tool says "deduplicated match rows". The validator does not check it. A wording rule or a tighter prompt would need a ScriptedModel test and a verifying paid run.
3. **Judge packet omits the engine-derived age sentence (test-harness gap).** Fixing the packet (or the judge instructions) is not a model change; it was not done in this run to avoid a second judge call.
4. **Lens export.** The Eval span `eval.prompt-25c.live-assessment` was exported with `eval.subject_run_id`, `eval.subject_trace_id`, deterministic and semantic results, and the redacted judge output. Lens read endpoints return 404 in this build, so the export was not read back. Owner should check trace IDs above in the dashboard.
5. **Span contents on the live run.** Not read back (404). The diagnostics, the `scouting.agent_output` span and the output preview are verified only by focused tests.

## 6. Requirement coverage

| Requirement | Status |
|---|---|
| Trace ID through discovery, candidate selection, Agent context and MCP arguments | Traced in code. Arguments not stored, so the MCP argument for rank-1 is not confirmed |
| Cause of `player_not_found` | Not confirmed; model transcription most likely (section 2) |
| Exact canonical IDs, snapshot and population guards kept | Kept; all five candidates resolve through the connector |
| Five candidates verified through the real connector before paid inference | Done (probe, all `ok`) |
| `model.turn.2` schema failure investigated | Diagnostics added, prompt limits stated. Truncation not proven. The 25C live run validated |
| Grounding not weakened | Unchanged |
| Bounded, sanitized failure diagnostics | Done, 8 unit tests and 2 workflow tests |
| Deterministic Anvia Evals | Done, 4/4 offline |
| Failed assessments recorded as evaluation failures | Done in the Eval driver (coverage and semantic failures recorded) |
| One additional live DeepSeek assessment | Done, validated |
| Luna 6 semantic evaluation of valid responses only | Done, one scorable judgement; FAIL |
| Unscorable cases recorded explicitly | Judge call failures (400 at temperature 0, empty reasoning output) recorded in section 4. Final judgement scorable |
| Eval results and trace IDs exported to Lens | Exported; not read back (404) |
| Root workspace regression | See section 3 |

## 7. Open items

- Owner decision: whether to approve one more paid assessment to verify an identity or wording fix. No such fix is applied yet.
- Owner: check the Lens dashboard for trace `0ec9dfc9d1d979ffb40065e24f1d70d6` (validated run) and the Eval trace for run `593a280e…`.
- Patrick Dorgu's family (FB in the 23I-F table; DMF by exact label `DML`).
- Lucas Bergvall's DOB inferred from profile age.
- Gate C remains blocked. Real-data tactical scoring remains disabled.
