# Prompt 24B — Capability amendment (OpenPlay snapshot, dev)

Date: 2026-12-04. Owner decisions (Prompt 24B):
- External LLM processing through Devscale authorized for the approved 23-player population.
- Up to 3 live assessment runs with `deepseek-v4.1-flash`, total budget USD 1.
- Capability amendment through a new activation review on the existing active snapshot.

Reviewer of record: Rico Fajar Afandi (as in 23I-H).

## 1. Amendment

| Item | Value |
|---|---|
| Snapshot | `6db9f288-5ae7-4694-97de-b88f236759e6` (OpenPlay 2025/26, `wonderscout_dev`) |
| Manifest checksum | `d88f463977ba637189282bc8aac28eaf6b6f7d6234de1dc8d92411a7161312f7` (unchanged) |
| Population checksum | `20dcb65b4a8fb401b1f9b4adba03dc47e3970d31be3b950d5b8a2d4fe11cebef` (unchanged; 23 players) |
| Capabilities before | `discovery` |
| Capabilities after | `discovery`, `assessment` |
| External LLM processing | authorized (`llmProcessingAuthorized: true`), provider Devscale, model `deepseek-v4.1-flash` |
| Tactical scoring (`tactical-scoring:*`) | not approved. Gate C blocked |
| Activation time | unchanged (original activation 2026-12-04T06:18:32.371Z) |

The original 23I-H activation review is kept. The amendment writes it to `snapshot_activation_history` in the same transaction, and the new evidence records its checksum in `supersedes`.

## 2. Mechanism

- Migration `0010_activation_amendment`: an active snapshot may change only its `activation_evidence`. Every other column stays protected. The superseded evidence is appended to `snapshot_activation_history`, which is append-only.
- `amendActivationCapabilities` (packages/db): locks the row, checks the `activation` scope, manifest binding, reviewer and evidence reference, that capabilities only grow (`discovery`/`assessment` only), that `assessment` needs LLM authorization, that the restated population equals the stored one, and that it equals the live verified-DOB population.

## 3. Limits recorded with this review

- The identity (B3), metric-validation (B4) and methodology flags are carried from 23I-H and the owner's approval. This review did not independently re-verify them.
- Open owner point from 23I-H still stands: Patrick Dorgu is in the FB family in the 23I-F table but maps to DMF by exact label `DML`.
- Lucas Bergvall's DOB (2006-02-02) is inferred from the Tottenham profile age and the news page date. The news page does not state a date of birth.

## 4. Verification (this package)

| Check | Result |
|---|---|
| Migration `0010_activation_amendment` applied to `wonderscout_dev` | done (11 migrations recorded) |
| Amendment on dev snapshot `6db9f288…` | done. Dev state: `active`, capabilities `discovery`, `assessment`; history row holds the 23I-H review (`discovery` only) |
| db tests, `wonderscout_test` | PASS 109/109 (new `test/amendment.test.ts`: 8 cases; migration expectations updated for the history table and count 11) |
| db typecheck | PASS |

Amendment tests cover: the happy path (history preserved, checksum chain, activation time, manifest and population unchanged); refusal without LLM authorization; refusal to remove a capability or change nothing; refusal of tactical scoring (Gate C); refusal on population drift after activation; refusal of a foreign manifest or missing `activation` scope; refusal on a non-active snapshot; and database protection of the active row and the append-only history.

## 5. Not done in this package (Prompt 24B remains open)

- Discovery-based real-data assessment is not wired. The workflow is role-based end to end: `scouting_runs.role_id` is NOT NULL, the Agent receives role-engine candidates, and retrieval is per role. Supporting a role-less discovery assessment needs a schema decision, workflow and guard changes, and API/UI work. It was not started, so no paid run was made.
- Stored-assessment numeric re-check (`value` on `CheckableAssessment` claims) not done.
- Live runs (max 3, USD 1 cap): NOT RUN. Pricing is not published by the gateway, so the USD cost cannot be computed; it would be reported as unpriced, with the token counts.
- Automatic paid retries: the Agent still sets `retries.maxAttempts: 2` for structured-output failures. Live runs must disable this before any paid call.
- API and UI real-data verification: NOT RUN. No authenticated dev session was provided.
- Gate C remains blocked. No commit, push, PR or merge has been made for this package.
