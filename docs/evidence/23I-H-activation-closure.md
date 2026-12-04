# Prompt 23I-H — Activation and closure (OpenPlay discovery, dev)

Date: 2026-12-04. Owner decision: "Option 1 approved for the reviewed 23-player OpenPlay subset, for authorized local discovery only."
Reviewer of record: Rico Fajar Afandi (as directed by the owner).

## 1. Activation status

| Item | Value |
|---|---|
| Snapshot | `6db9f288-5ae7-4694-97de-b88f236759e6` (OpenPlay 2025/26, `wonderscout_dev`) |
| Status | `active` (was `staging`), activated 2026-12-04T06:18:32.371Z |
| Manifest checksum | `d88f463977ba637189282bc8aac28eaf6b6f7d6234de1dc8d92411a7161312f7` |
| Capabilities | `discovery` only |
| External LLM processing | not authorized, so `assessment` is disabled |
| Tactical scoring (`tactical-scoring:*`) | not approved. Gate C blocked |
| Reviewer | Rico Fajar Afandi |
| Evidence reference | `docs/evidence/23I-G-gate-b-closure.md; docs/evidence/23I-H-activation-closure.md` |
| Population checksum | `20dcb65b4a8fb401b1f9b4adba03dc47e3970d31be3b950d5b8a2d4fe11cebef` |

The B3 identity, B4 metric-validation and methodology flags were recorded as set. They come from the owner's approval and the 23H records. This package did not independently verify them.

## 2. Approved population (23)

Population = the snapshot's players with `dob_verification_status='verified'`, checked against the 23 owner-reviewed IDs. The live set matched exactly before activation.

Family counts, by the exact-label map (`packages/db/src/ingestion/positions.ts`), read from `player_season_stats.exact_position`:

| Family | Count | Players |
|---|---|---|
| GK | 3 | Verbruggen, Lammens, Kinsky |
| CB | 3 | Heaven, Yoro, Acheampong |
| FB | 2 | Kerkez (DL), Rico Lewis (DR) |
| DMF | 5 | Anderson (DMC), Lewis-Skelly (DMC), Mainoo (DMC), Gray (DMC), Dorgu (DML) |
| CMF | 2 | Fernandes (MC), Miley (MC) |
| AMF | 3 | Rogers (AMC), Hinshelwood (AMC), Bergvall (AMC) |
| RWF | 1 | Diallo (AMR) |
| LWF | 3 | Bobb (AML), Tel (AML), Garnacho (AML) |
| FW | 1 | Šeško (FW) |
| **Total** | **23** | |

**Reconciliation.** 23I-G reported FB 3 and DMF 5 (sum 24). Dorgu was counted in both: his exact label is `DML`, which maps to DMF. Corrected: FB 2, DMF 5, total 23. 23I-F's table of 26 is correct for its own scope.

**Open owner point.** Dorgu is listed under FB in the 23I-F evidence table, but the label map assigns him to DMF. The map was not changed. Confirm the family for him.

Excluded (not in the population): Lewis Hall, Yehor Yarmoliuk and Nico O'Reilly (reverted to `missing` in 23I-G), and the 9 provisional players in 23I-F §2 (never persisted).

## 3. Lucas Bergvall DOB: nuance for the owner

- Accepted DOB: 2006-02-02 (owner decision).
- Source references stored: the Tottenham profile (`/player/570526/lucas-bergvall/biography`, which shows "Age … 2 Feb 2006") and `https://www.tottenhamhotspur.com/news/986448`.
- The news page does **not** state a date of birth. It says "Turning 18 today (Friday 2 February)" and is dated 02 Feb 2024. That implies 2 Feb 2006 but does not state it. The DOB is an inference from that page, with the profile age as the other source. The owner should know this.

## 4. Binding and drift protection (implemented)

- `activateSnapshot` requires `approvedPopulation`. In the transaction, it refuses unless the approved set (player id, DOB, DOB source ref) exactly equals the snapshot's current verified-DOB population. It stores the set and a sha256 `populationChecksum` in `activation_evidence`.
- `runDiscovery` on provider-data snapshots re-checks the live verified-DOB population against the stored approval. Any revocation, expansion or changed DOB reference is refused with `real_data_blocked` ("renewed approval required").
- Tests: `packages/db/test/activation.test.ts` (mismatch refused, match activates with population stored) and `packages/scouting-service/test/real-discovery.test.ts` (discovery blocked after revocation and after expansion, then restored).

## 5. Verification

| Check | Result |
|---|---|
| db activation and migration tests (`wonderscout_test`) | PASS (10/10) |
| scouting-service real-discovery tests | PASS (5/5, includes drift tests) |
| Workspace typecheck (all packages and apps) | PASS |
| Full workspace regression | see §6 |
| Live discovery, nine families × minutes 450 / 900 / 1350 (dev, service level) | PASS. See §5b |
| Tactical scoring refused on live data | PASS. `inside-forward`, `advanced-playmaker` and `tactical-scoring:inside-forward` all refused with `real_data_blocked` |
| Assessment disabled on live data | PASS. Refused with `real_data_blocked` (no `assessment` capability; `llmProcessingAuthorized:false`) |
| Unapproved records excluded on live data | PASS for DOB status: 0 candidates outside the 23 at every family and threshold. Minutes thresholds shrink the set (ALL: 23 → 19 → 16). Positionless and age exclusions are covered by unit tests, not live |
| Every season-total minutes citation covers all match rows (live) | PASS: 23 of 23 candidates cite exactly their `player_match_stats.parquet` rows (counts 7–38) |
| API discovery (`POST /api/scouting/discovery`) against dev snapshot | NOT RUN. The API harness uses `wonderscout_test` with its own fixtures, not dev data. No owner sign-in or dev session was supplied, and no account or password was created |
| UI discovery against dev snapshot | NOT RUN. Same reason |
| API and web discovery on fixture data | PASS as part of the workspace regression (api 110/110, web 53/53) |

### 5a. Earlier blocker (resolved in 23I-I and 23I-J)

The OpenPlay metric namespace was refused by the synthetic-only guard, then season totals failed the one-record citation rule. Both are resolved: the guard accepts the provider namespace for discovery only, and discovery uses a read model (`packages/scouting-service/src/discovery-population.ts`) that requires a season total to cite every match row for that player.

### 5b. Live discovery results (23I-J, dev snapshot `6db9f288-5ae7-4694-97de-b88f236759e6`)

Snapshot: 537 players; 23 with verified DOB, 514 missing. `dataProvenance` is `provider-data` for every call.

| Minutes | ALL candidates | Family counts |
|---|---|---|
| 450 | 23 | GK 3, CB 3, FB 2, DMF 5, CMF 2, AMF 3, RWF 1, LWF 3, FW 1 |
| 900 | 19 | GK 2, CB 2, FB 1, DMF 4, CMF 2, AMF 3, RWF 1, LWF 3, FW 1 |
| 1350 | 16 | GK 2, CB 1, FB 1, DMF 4, CMF 2, AMF 2, RWF 1, LWF 2, FW 1 |

Evidence check at 450 minutes: each candidate's `minutes` evidence cites exactly the match rows of its player (`sourceNamespace: openplay`, aggregation method and policy carried). Match-row counts range 7–38; no candidate cites a single match row for a season total.

Scoring and assessment checks run on the same snapshot all returned `real_data_blocked`.

Thin families (RWF one player; FB two) remain as documented in §2.

## 6. Regression

Full workspace regression (`pnpm -r run test`, `wonderscout_test`): exit 0 (`REGRESSION_EXIT=0`). Per-package totals: 101, 54, 119, 20, 150, 90, 39, 143, 110, 53 passed; no failures. Typechecks for db, scouting-service, mcp-server, api and web are clean after a rebuild of all `packages/*`.

Log: `/tmp/claude-1000/-home-ricofa-ai-product-wonderscout/efd37bd2-31ef-4cd3-937e-922127aa6f41/scratchpad/regression_23IJ.log`.

### 5a. Blocker: real discovery cannot read OpenPlay metrics

`packages/scouting-service/src/mapping.ts` (committed at HEAD) refuses every metric whose namespace is not `synthetic-fixture`:

> metric key_passes belongs to namespace "openplay"; only "synthetic-fixture" is accepted (`real_data_blocked`)

The activation and drift checks run before this mapping. The error therefore occurs for every discovery call on the OpenPlay snapshot, so no real discovery output exists yet. The earlier real-data tests pass only because their fixtures use the synthetic namespace.

The guard is a deliberate safety control, so it was not changed in this package. Making real discovery work needs an owner decision. One option: accept the provider namespace only when the `discovery` capability is approved and the population check passes. Tactical scoring would remain refused.

## 6. Regression

See the result line appended below.

## 7. Not done

- Live API and UI verification (no sign-in).
- Live real-data discovery output (§5a).
- Gate C remains blocked. Prompt 24 not started. No merge.

## 7. Prompt 23I-I status (runtime fix, not complete)

- Fixed: the OpenPlay metric namespace is accepted only for `discovery` on provider-data snapshots, and only as the single namespace shared by all observations. The synthetic guard is unchanged; mixed namespaces are refused.
- Fixed: provider positions are read from each player's identity-context record (linked by `player_external_ids`), citing that source record. Provider players with no exact position are left out of the mapped set; synthetic snapshots still fail on a missing position.
- Tests: scouting-service 83/83, mcp-server 39/39, typechecks for db, scouting-service and mcp-server clean.
- Live discovery: NOT VERIFIED. Blocked by `minutes must cite exactly one source record`. OpenPlay season metrics are sums over many `player_match_stats.parquet` rows, but the engine provenance contract (`minutesSourceRecordId`, per-metric `sourceRecordId`) allows one record. Citing one match row would mislabel provenance. Widening the contract touches the engine, MCP tool schema, persistence and workflow validation; it needs an owner decision.
- Not committed. Not merged. Gate C remains blocked.

## 8. Prompt 23I-J status (aggregate provenance, runtime verified for discovery)

- Done: discovery-only read model (`discovery-population.ts`). Provider season totals must cite every `player_match_stats.parquet` row of the player in the snapshot namespace; partial, extra or foreign citations are refused. Synthetic data still needs exactly one record. Engine, tactical scoring, MCP and persistence contracts are unchanged.
- Done: `buildDiscoveryPopulation` pure tests (7): full citation accepted with aggregation carried; partial and extra citations refused; mixed or synthetic namespace under provider refused; positionless excluded; minutes mismatch refused. Mapping suite 17/17.
- Done: fixture builder registers provider-shaped fixtures in their own namespace (`fictional-provider`), so provider fixtures no longer carry the synthetic namespace.
- Live discovery verified on the dev snapshot (§5b). Scoring and assessment refused.
- Not run: API and UI discovery against the dev snapshot (no authenticated dev harness; see §5).
- Limitations: the 23 verified players all have a context position, so the positionless exclusion is shown by unit tests only. Age-window exclusion was not varied live. Snapshot stays `active` for discovery only. Gate C remains blocked; assessment and real-data tactical scoring remain disabled. Prompt 24 not started; no merge.
