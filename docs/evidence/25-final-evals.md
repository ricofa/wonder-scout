# Prompt 25: final evals and demo readiness

Date: 2026-12-04. Branch `feat/prompt-25-final-evals`. Snapshot `6db9f288-5ae7-4694-97de-b88f236759e6` (approved, 23-player population, capabilities `discovery`, `assessment`). Dev database at 12 migrations.

**Status: Prompt 25 closure documented. Real-data assessment quality is NOT accepted.** The final live suite (section 9) ran five fresh real-data assessments with the native Eval and Luna 6. Two validated, two failed on invalid Agent output and one was rejected. The Eval passed 1 of 5 cases (20%) and 41 of 55 metric results (74.5%). Section 10 gives the closure record. Gate C remains blocked and real-data tactical scoring remains disabled.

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

## 8. Prompt 25D: recovery, fixes and native Eval

### 8.1 Recovered state and interruption point

- The interrupted session had written, uncommitted: candidate references (`C<rank>`) with a MCP guard (`candidate-refs.ts`), the calculation-method wording rule, the matching prompt rule, the `candidate_not_in_run` diagnostic, and the native Eval (`assessment-eval.ts`, `run-assessment-evals.ts`). Tests for them were in the tree.
- Interruption point: after discovery run `640babac-6c0d-4c20-94b8-e5cc3c05f8d9` (14:09 UTC), which abstained with `limitation_contradicts_evidence`. No live run was recorded after it.
- Paid discovery runs on the database (all `deepseek-v4.1-flash`, all five tool calls or fewer):

| Run | Started (UTC) | Result | Recorded in |
|---|---|---|---|
| `9ba01e50-3336-4c23-8532-6b7c7e3bc175` | 2026-12-04 08:22 | abstained, `insufficient_evidence` | not in 25C doc |
| `6b4baf64-baf3-4870-acb4-eca4f1f43705` | 09:25 | failed, `agent_output_invalid` | 25C doc |
| `593a280e-3c89-435d-a2d2-322aef206702` | 13:22 | validated (4 of 5 described) | 25C doc |
| `640babac-6c0d-4c20-94b8-e5cc3c05f8d9` | 14:09 | abstained, `limitation_contradicts_evidence` | not in 25C doc |

- Luna 6 judge calls: one scorable judgement is recorded in section 4 (FAIL). No further judge call has been made in 25D.

### 8.2 Changes in 25D

| Area | Change |
|---|---|
| MCP identity (25D) | The Agent passes `C<rank>` as `playerId`. `guardCandidateTools` maps it to the canonical UUID before the MCP server is called. A playerId that is neither a canonical candidate of the run nor its reference is refused with `candidate_not_in_run` and no server call. The population and snapshot guards are unchanged. |
| OpenPlay wording (25D) | A calculation-method rule (`event`, `deduplicated`, `match rows`, `summed`, `derived` and similar) applies to summaries (`unsupported_claim`) and now to model limitations too. The Agent prompt forbids the same words. |
| Engine age (25D) | The `limitation_contradicts_evidence` age check was already in HEAD. Run `640babac…` shows it refusing a limitation that said age was missing although the engine recorded every age. The Eval also checks the engine's age line against the stored ages. |
| Native Eval (25D) | `runEvalCli()` with `lens.evalReporter({ includePayloads: true })`. Deterministic metrics always. The Luna semantic metric runs only without `--deterministic-only`. The target returns the stored output, so the Eval makes no model call. |
| Fixture export (25D) | `export-assessment-fixtures.ts` reads the run, its described candidates (first five by rank) and the stored assessment from the database, and calls `get_player_stats` through the read-only MCP producer. It makes no model call. |

### 8.3 Verification

| Check | Result |
|---|---|
| `pnpm typecheck` | PASS (exit 0) |
| `pnpm run build` | PASS (exit 0) |
| shared (`assessment-checks`) | PASS 30/30 (3 new calculation-wording tests, one covering limitations) |
| scouting-workflow (`vitest run`, `wonderscout_test`) | PASS 175/175 (14 files) |
| root `pnpm test` (`QDRANT_*` and `TEST_DATABASE_URL` set, `wonderscout_test`) | See the table below |

Root regression, full run after the final change:

| Package | Result |
|---|---|
| db | PASS 115/115 (14 files) |
| rag | PASS 54/54 (7 files; Qdrant variables set, so no skips) |
| scouting-engine | PASS 119/119 (11 files) |
| shared | PASS 30/30 (3 files) |
| apps/web | PASS 153/153 (25 files) on the isolated rerun. The first pass in the same root run had three 5 s timeouts (`DiscoverPanel` x2, `HistoryPage` x1), the known load-related flake recorded in section 3. Isolated rerun: no failures |
| scouting-service | PASS 95/95 (13 files) |
| scouting-workflow | PASS 175/175 (14 files) |
| mcp-server | PASS 39/39 (3 files) |
| apps/api | PASS 114/114 (15 files) |
| spikes/anvia-compat | PASS 60/60 (12 files) |

Earlier rag run without the Qdrant variables showed 8 skips. That was a harness setup error, not a code result, and the rerun above has no skips.

### 8.4 Native Eval run on stored output (no paid call)

Fixture: stored validated run `593a280e-3c89-435d-a2d2-322aef206702`, exported read-only (five described candidates, engine ages 20, 21, 23, 23, 23, five tool results).

Command: `dist/scripts/run-assessment-evals.js <fixture> --deterministic-only` (`ANVIA_LENS_CAPTURE_MODE` unset, so `safe`). Eval run ID `1b8ed626-b026-432c-941f-a0dbb48037cd`. Exit code 1 (a metric failed, as `runEvalCli` reports).

| Metric | Result |
|---|---|
| status_validated | PASS |
| tool_calls_within_cap | PASS (5 of 5) |
| candidates_within_run | PASS |
| **candidate_coverage_all_five** | **FAIL** (missing rank 1; the identity question in section 2 is still open for this stored run) |
| summaries_no_digits | PASS |
| limitations_no_digits | PASS |
| methodology_ref_present | PASS |
| **no_calculation_method_wording** | **FAIL** (5 texts: all summaries say "event-derived rows"; one limitation says "summed season figure from deduplicated match rows") |
| claims_match_tool_results | PASS |
| engine_age_line_matches_engine | PASS (20 to 23) |

The stored output predates the 25D rules. The run therefore shows the defects, and it does not show that the fixes work. Results: 8 pass, 2 fail.

Semantic metric: not run. The judge is a paid call, and the 25C judgement for the same output (section 4) is the valid evidence on file. It stays FAIL.

### 8.5 Lens

- The Eval was exported through `lens.evalReporter`. The run exited with no reporter errors in the log.
- Lens read endpoints are not readable from this build: the SDK has no run read method and the probed paths return 404. The Eval run ID above must be checked in the Lens dashboard by the owner.

### 8.6 Remaining blockers

1. **Owner approval for one new paid discovery assessment.** The candidate-reference and calculation-wording fixes are tested offline (ScriptedModel) but have not been run against the live model. A verifying run needs explicit approval. Do not repeat the four runs in 8.1.
2. **Owner approval for a Luna 6 judgement on any new output**, if the semantic metric is wanted for the new run.
3. The `snapshot_inconsistent` failure in scouting-service is still not isolated (section 3).
4. Gate C remains blocked. Real-data tactical scoring remains disabled.

## 9. Prompt 25D: final live evaluation and closure

Date: 2026-12-04. Branch `feat/prompt-25-final-evals`, PR #20. Environment: `wonderscout_dev`; approved 23-player snapshot `6db9f288-5ae7-4694-97de-b88f236759e6` (active, `discovery` and `assessment`); production model `deepseek-v4.1-flash`; Luna 6 judge (`gpt-6-luna`); the real Agent, MCP producer and Qdrant methodology retrieval; Lens `captureMode=full`. No ScriptedModel, mocks or synthetic fixtures.

### 9.1 Lens integration changes

| Change | Result |
|---|---|
| Assessment trace correlation | Eval cases carried no trace reference (0% coverage). Fixtures now set `metadata.traceId` and `traceObserver: 'lens'`, which the SDK's default selector reads. Five of five cases carry a trace. Two offline tests cover a linked and an unlinked case |
| Service name and environment | Eval client uses `wonderscout-scouting-workflow` (the workflow's telemetry name) and `NODE_ENV`, else `development` (the API's default). Previously `wonderscout-anvia-compat-spike` and `spike` |
| Semantic metric | One `gEval` per case (`semantic_consistency_and_limitations`, threshold 0.8), zero retries by default. Temperature is dropped and `maxTokens` is 6000, as before. Metric unchanged |
| Full payload capture | `ANVIA_LENS_CAPTURE_MODE=full`. Redaction of configured secrets and credential patterns is unchanged |
| Flush and close | The live driver calls telemetry shutdown before exit. The Eval client closes in `finally` |
| Live driver | `apps/api/src/run-live-assessments.ts`. Five cases, each run once, through the production runner used by the HTTP route. A failed case is recorded and the next case still runs. No retries |

### 9.2 Paid calls (bounded suite, approved)

- DeepSeek assessment runs: **5**, one per case. No retry, no repeat.
- Luna 6 judgement requests: **5**, one per case (one `gEval` per case, zero retries). Judge tokens for the suite: 31,867 in total.
- Not paid: the fixture export (database and read-only MCP producer), the read-only discovery preview used to choose cases, and the Eval target (it returns the stored output).
- Earlier runs from sections 4 and 8 were not repeated.

### 9.3 Cases and fresh assessment outputs

| # | Case | Families | Minutes | Ages | Discovery run | Workflow status | Reason | Trace ID | Latency |
|---|---|---|---|---|---|---|---|---|---|
| 1 | defenders-450-min | GK, CB, FB | 450 | 16–25 | `a938ebc9-2f8e-4509-9554-239f37f5cbaf` | abstained (business outcome `failed`) | `agent_output_invalid` | `8e307d9f33ec42163082af1b10b8a6d7` | 30.2 s |
| 2 | midfield-900-min | DMF, CMF | 900 | 16–25 | `2dbbd3e3-a22f-40ef-8931-da3c7be4b8da` | validated | none | `e689acdc3624aaee8fc4168079ffe13f` | 28.3 s |
| 3 | wide-attack-1350-min | AMF, LWF, RWF | 1350 | 16–25 | `b7fcc2ed-74a9-41b8-8c73-1fcf1249c7cc` | validated | none | `5afc6d250105de1d6e7002734b44943c` | 24.0 s |
| 4 | forwards-450-min-18-23 | FW, LWF, RWF | 450 | 18–23 | `7c4e4758-96c8-4fb9-85e9-3b9b37b9cea4` | abstained (business outcome `failed`) | `agent_output_invalid` | `f1db759fd5dc08e7d3ce7e5f17a004bc` | 31.2 s |
| 5 | mixed-1350-min | FB, DMF, AMF, FW | 1350 | 16–25 | `dc2c2ce6-76ed-4e97-868d-9be30cc119be` | abstained (business outcome `rejected`) | `limitation_contradicts_evidence` | `f80bc03a2e6ef48074a0facd3cedf292` | 23.9 s |

All five runs have engine outcome `candidates_found` and five described candidates (the cap). The driver reports status `abstained` for runs 1, 4 and 5, with business outcome `failed` for runs 1 and 4 and `rejected` for run 5. The Eval fixture shows the stored attempt status `failed` for runs 1 and 4 and `abstained` for run 5. Only stable codes are recorded here.

### 9.4 Native Eval result (Eval run `bc2a6544-da8d-43d0-bd9b-765f6c873174`)

Header: 5 cases, 1 pass, 4 fail. 55 metrics, 41 pass, 14 fail, 0 invalid. Eval wall clock 18.7 s.

| Metric | Type | Passed (of 5) |
|---|---|---|
| status_validated | deterministic | 2 |
| tool_calls_within_cap | deterministic | 5 |
| candidates_within_run | deterministic | 5 |
| candidate_coverage_all_five | deterministic | 2 |
| summaries_no_digits | deterministic | 5 |
| limitations_no_digits | deterministic | 5 |
| methodology_ref_present | deterministic | 2 |
| no_calculation_method_wording | deterministic | 5 |
| claims_match_tool_results | deterministic | 5 (vacuous on the 3 runs with no assessment; real check on 2) |
| engine_age_line_matches_engine | deterministic | 2 |
| semantic_consistency_and_limitations | Luna 6 | 3 |

Case results: run 3 passed. Run 2 failed only the semantic metric (score 0.4, threshold 0.8). Runs 1, 4 and 5 failed their deterministic checks. Run 4 also failed the semantic metric.

What the results show:
- The two validated runs (2 and 3) pass the calculation-wording rule and cover all five described candidates on live output. The 25D changes to wording and candidate references are therefore confirmed on live output, for these two runs only.
- Run 2's semantic failure is a judge finding. The judge read the summary label "Central and defensive midfield candidate" as a tactical-role claim. The label is the position family. Whether this is a wording defect or judge overreach is an owner decision. No metric or threshold was changed.
- For the three runs with no assessment, the semantic metric passes, because there is nothing to judge. Those cases are scored as failures by the deterministic status and coverage checks. This is recorded as metric behaviour and was not changed.
- Runs 1 and 4 ended with `agent_output_invalid`: the structured output did not pass validation. This is the same class of failure as the 25C schema issue. Its cause was not isolated in this run, and no fix was applied.

### 9.5 Trace coverage, latency, tokens and cost

- Trace coverage: five of five driver runs returned a trace ID, and all five exported fixtures carry it. The selector test covers the linking rule on a synthetic case; it was not re-run against the five live Eval cases. Whether Lens shows each link is not readable from this build; the owner should confirm in the dashboard.
- Latency: driver wall clock per run 23.9–31.2 s (137.6 s for the five runs). Eval wall clock 18.7 s.
- Tokens: judge total 31,867 tokens for the five judgements. Agent token counts are not stored in the database and are only in the Lens trace, which was not read here.
- Cost: not computed. The repository has no price table.
- Span statuses: the workflow span sets ERROR only for business outcome `failed` and OK for `completed`, `abstained` and `rejected`. This is the existing `withWorkflowSpan` rule, unchanged. Runs 1 and 4 therefore carry ERROR spans. Lens was not read back.

### 9.6 Final requirement coverage

| Requirement | Result |
|---|---|
| Fresh real-data assessments evaluated | Done: five runs from the latest implementation, two validated |
| Deterministic and Luna 6 results in Lens Runs and Results | Eval run `bc2a6544-…` exported through `lens.evalReporter`. Owner to confirm the Luna metric in Lens |
| Assessment traces linked to cases | Five of five in the data. Lens link to confirm |
| Candidate aliases and MCP identity | Validated runs cover five of five candidates. Claims match tool results in five of five |
| Aggregate provenance | Minutes claims carry source record IDs in the validated outputs |
| RAG grounding | Methodology references present in the two validated outputs; absent from the three runs with no assessment |
| Structured outputs | Two of five runs failed validation (`agent_output_invalid`). Open |
| Numerical accuracy | Claims match tool results in the two validated outputs (10 of 10 minute claims). The other three runs have no claims |
| Candidate coverage | All five candidates covered in the two validated outputs; not covered in the three runs with no assessment |
| Factual grounding and hallucinations | Semantic check passes three of five. One validated summary was judged to overreach (run 2) |
| Tactical interpretation | Not scored. Tactical scoring stays disabled. The semantic check flagged one role label |
| Response relevance | Not measured as a separate metric. No metric was added, to keep scope |
| Workspace verification | Spike tests 62 of 62 with the test database exported. Spike and API typechecks and builds pass |

### 9.7 Demo readiness and remaining limitations

**Not ready to demonstrate validated real-data assessments as a quality claim.** Two of five fresh runs validated. Two failed on invalid output, and one was rejected by the limitation check. The Eval passed one of five cases. A demo can show the pipeline, the candidate limits, the trace path and these results, stated as they are.

1. Structured-output failures (two of five) are not fixed. Fixing them needs owner approval for a verifying paid run.
2. Run 2's semantic failure needs an owner decision on whether the label is a defect.
3. The semantic metric passes abstentions, so it does not catch an empty output.
4. Tactical interpretation and response relevance are not measured as separate metrics.
5. Lens visibility of the Luna metric, the trace links and the span statuses was not read back. The owner should check the Eval run and the five trace IDs.
6. The cost is not computed. Agent tokens are only in Lens.
7. Five cases, one run each. These results do not support a rate or a statistical claim.
8. The SDK logged the warning "Api key is used with unsecure connection." during the driver run. The owner should check the configured API base URL. Its value is not recorded here.
9. The `snapshot_inconsistent` failure in scouting-service is still not isolated (section 3).
10. Gate C remains blocked. Real-data tactical scoring remains disabled.

### 9.8 Commands used

- Driver: `cd apps/api && ANVIA_LENS_CAPTURE_MODE=full node --env-file-if-exists=../../.env dist/run-live-assessments.js <principalUserId>`
- Eval: `cd spikes/anvia-compat && ANVIA_LENS_CAPTURE_MODE=full node --env-file=../../.env dist/scripts/run-assessment-evals.js <fixtures.json>`
- Fixture export and the read-only discovery preview are in the scratchpad and are not committed.

## 10. Prompt 25 closure

Date: 2026-12-04. No paid inference, no model calls, no evaluation threshold or metric change, no new features. Owner confirmed in the Lens dashboard: native Eval reporting works, Luna 6 semantic results are visible, trace coverage is 100%.

### 10.1 Outcomes (actual, not adjusted)

| Measure | Result | Basis |
|---|---|---|
| Fresh real-data assessments | 5 | Section 9.3 |
| Validated assessments | 2 of 5 (40%) | runs `2dbbd3e3…` and `b7fcc2ed…` |
| Case pass rate (Eval) | 1 of 5 (20%) | Eval run `bc2a6544-da8d-43d0-bd9b-765f6c873174`; only `b7fcc2ed…` passed every metric |
| Metric pass rate | 41 of 55 (74.5%) | Owner-confirmed Lens figure matches the log |
| Trace coverage | 5 of 5 (100%) | Driver trace IDs; owner dashboard confirms |
| Structured-output failures | 2 of 5 runs (`agent_output_invalid`) | `a938ebc9…`, `7c4e4758…`; cause not isolated |
| Limitation-check rejection | 1 of 5 | `dc2c2ce6…` (`limitation_contradicts_evidence`) |
| Judge tokens | 31,867 | Eval usage line; Agent tokens not stored (TD-44) |
| Driver latency | 23.9–31.2 s per case; 137.6 s total | Driver output |
| Eval wall clock | 18.7 s | Eval log |

Failed traces are preserved in the record: the trace IDs of the failed runs (`8e307d9f…`, `f1db759f…`, `f80bc03a…`) are listed in section 9.3. The app cannot read Lens, so the owner should confirm they are present in the dashboard. No failed run was retried or removed.

### 10.2 Vacuous metric passes

Seventeen of the 41 passes check nothing. The three runs with no assessment still passed these metric results:

- `candidates_within_run`, `summaries_no_digits`, `limitations_no_digits`, `no_calculation_method_wording`, `claims_match_tool_results`: 5 metrics on each of the three runs (15 passes).
- The Luna 6 semantic metric passed on the two abstentions with no text (`a938ebc9…`, `dc2c2ce6…`): 2 passes.

Without these, the meaningful passes are 24 of 55 metric results (43.6%). The rate reported in 10.1 is the Eval's own number and is not corrected here. Recorded as TD-41; no metric was changed.

### 10.3 Semantic grounding limitations

- The Luna 6 judge flagged one validated summary (`2dbbd3e3…`, score 0.4) because every candidate summary starts "Central and defensive midfield candidate". It judged the position family as a tactical-role claim. Whether this is a wording defect or judge overreach is an owner decision (TD-42).
- The semantic check is one judge score per case. It covers consistency and limitations only. It does not separately measure tactical interpretation or response relevance.
- Each validated output's claims were checked by deterministic code against the tool results. The judge's semantic score does not replace that.
- Only two outputs were semantically judged as usable text. The evidence base is too small for a rate.

### 10.4 Insecure API connection warning

- Warning text: `Api key is used with unsecure connection.`
- Source: the Qdrant client (`@qdrant/js-client-rest`), which prints it when `QDRANT_URL` uses `http`. It is not from the model client or the Lens client.
- Configuration checked by name, values not printed: `QDRANT_URL` is `http` on a loopback host, so the API key goes to this machine only. `OPENAI_BASE_URL` is `https` to a remote host and produces no warning. `ANVIA_LENS_BASE_URL` is `http` on loopback.
- Resolution: no credential is exposed over an untrusted network in this setup, so no code or infrastructure change was made. Recorded as TD-39 (P2). It must be fixed before any non-loopback Qdrant deployment.

### 10.5 Closure checks (AGENTS.md)

| Check | Result |
|---|---|
| Affected tests: spike suite (includes trace correlation and eval tests) | PASS 62/62, database-backed test included |
| Full regression before merge: `pnpm verify` (typecheck, build, `pnpm test` across ten packages) | PASS, exit 0, zero skips |
| Package test totals | db 115, rag 54, scouting-engine 119, shared 30, web 153, scouting-service 95, scouting-workflow 39, mcp-server 175, api 114, spike 62 |
| Environment for verify | `TEST_DATABASE_URL` on `wonderscout_test`; Qdrant strict mode with Qdrant variables exported by name; values not printed |
| Integration tests | Not run separately. No external contract changed in this stretch (the Lens service name and an Eval metadata field are internal). `test:live` not run, to avoid paid or live calls |
| Paid inference | None in this prompt |
| Secrets | No values printed or committed. `.env` not staged |

Earlier verify failure, for the record: the first verify run stopped at the rag suite because the Qdrant variables were not exported (TD-01 strict mode correctly refused). It was rerun with the variables exported and passed.

### 10.6 Requirement coverage (final)

| Requirement | Status |
|---|---|
| Native Anvia Eval, reporter, Lens visibility | Done. Owner confirmed Eval and Luna 6 results in Lens |
| Trace correlation (0% → 100%) | Done for the five live cases |
| Service name and environment | Done |
| Full payload capture with redaction | Done (`captureMode full`) |
| Reliable flush and close | Done (driver shuts telemetry down; Eval client closes in `finally`) |
| Representative real-data cases | Done: five cases across families, minutes and age bands |
| Failed and abstained outcomes recorded | Done: three non-validated outcomes preserved with reason codes |
| Structured outputs reliable | **Not met.** Two of five failed (TD-40) |
| Semantic grounding verified | **Not met.** Judge flags one case (TD-42); the check is not a full verification (TD-20) |
| Grounding and calculation rules | Met on the two validated runs |
| Metrics honest | **Partly met.** Vacuous passes recorded (TD-41) |
| Insecure connection warning | Assessed and recorded (TD-39); no credential exposed |
| Demo readiness | Limited. See 10.8 |

### 10.7 Debt recorded

- TD-39 Qdrant key over plain HTTP to loopback (P2)
- TD-40 Structured-output failures in live assessments (P1)
- TD-41 Metrics pass vacuously on null assessments (P2)
- TD-42 Semantic judge reads position label as tactical role (P2, owner decision)
- TD-43 `snapshot_inconsistent` intermittent, not isolated (P2)
- TD-44 Agent token usage and cost not stored (P3)
- TD-45 Discovery assessments call the paid model (P3, demo rule)
- TD-16 and TD-20 gained evidence.

Blockers still open: TD-40, TD-41, TD-42, TD-43, TD-29 (Gate B), Gate C blocked, tactical scoring disabled.

### 10.8 Final project summary

WonderScout's real-data discovery and assessment pipeline runs end to end on the approved 23-player 2025/26 population. The native Anvia Eval records deterministic and Luna 6 results in Lens, with a trace for every case. On five fresh assessments, two validated. One of the two passed every check. The other passed all deterministic checks and failed only the semantic judge (TD-42). Two failed on invalid structured output, and one was rejected by the limitation check. The Eval passed one case in five and 74.5% of metric results. Seventeen of the metric passes were vacuous, so the meaningful pass rate is lower.

Demo readiness: the product can be demonstrated, but not as evidence of assessment quality. Show the two validated stored runs, the abstentions and their reasons, and the Lens traces. Do not present a new assessment as validated without the caveat in TD-40.

### 10.9 Demo instructions

Prerequisites: Node 24, pnpm, the local Postgres and Qdrant services from `infra/`, and a `.env` with the variables used by the API (values stay in `.env`; do not paste them into a demo).

1. Install and build: `pnpm install` then `pnpm build` from the repository root.
2. Apply migrations: `pnpm -C packages/db migrate`.
3. Start the API on port 3000: `pnpm -C apps/api start`.
4. Start the web app on port 5173: `pnpm -C apps/web dev`, then open `http://localhost:5173`.
5. Sign in with the owner account whose principal was used for the Prompt 25D driver run.
6. Open the validated stored investigations (read-only, no model call):
   - Midfield 900-minute: `/scouting/2dbbd3e3-a22f-40ef-8931-da3c7be4b8da`
   - Wide attack 1350-minute: `/scouting/b7fcc2ed-74a9-41b8-8c73-1fcf1249c7cc`
7. To show an abstention with its reason, open `/scouting/a938ebc9-2f8e-4509-9554-239f37f5cbaf` (`agent_output_invalid`) or `/scouting/dc2c2ce6-76ed-4e97-868d-9be30cc119be` (`limitation_contradicts_evidence`).
8. Lens: open the native Eval run `bc2a6544-da8d-43d0-bd9b-765f6c873174` and the traces listed in section 9.3.

Do not start new discovery assessments during the demo. Each one calls the paid model and needs owner approval (TD-45).

### 10.10 Commands used for closure

- `pnpm verify` from the repository root, with `TEST_DATABASE_URL` pointing at `wonderscout_test`, and the Qdrant variables exported by name from `.env`.
- Spike suite: `pnpm test` in `spikes/anvia-compat`, same environment.
