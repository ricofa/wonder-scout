# Technical debt register

Each item has a priority, a status, a target milestone and acceptance criteria. An item is marked **Resolved** only when its acceptance criteria are met and the evidence is recorded below it.

Priorities: **P1** blocks a release or hides a safety property · **P2** weakens a guarantee or slows delivery · **P3** tidiness.

---

## TD-01 Qdrant test environment enforcement

- **Priority:** P1
- **Status:** Resolved (Prompt 22, 2026-12-03). Strict mode fails loudly; skips name the missing variables.
- **Target milestone:** Prompt 19 (before any real-model browser verification)
- **Context:** Qdrant-backed tests need `QDRANT_URL` and `QDRANT_API_KEY`. Without them the suite must fail loudly or skip with a visible reason, never pass silently.
- **Acceptance criteria:**
  - The sequential workspace regression fails when the Qdrant variables are absent, or reports each skip with its reason.
  - Required variables are exported from `.env` by name, without exporting the whole file.
  - The regression report shows zero unintended skips.
- **Evidence (Prompt 18B, 2026-12-02):** Variables were loaded by name through the scratchpad helper, never printed. The sequential `pnpm test` exited 0 with no skip lines in its log. The "fails when absent" criterion is not yet tested, so the item stays open.
- **Evidence (Prompt 22, 2026-12-03):** `packages/rag/test/td01.test.ts` runs a child vitest with `RAG_REQUIRE_QDRANT=1` and the Qdrant variables removed; it expects a failure naming TD-01 and `QDRANT_URL`, so the "fails when absent" criterion is now tested. `methodology-runtime.test.ts` reports each skip with its reason. The sequential workspace run had zero skip lines.

## TD-02 Browser-safe contracts

- **Priority:** P2
- **Status:** Resolved by Prompt 18
- **Target milestone:** Prompt 18
- **Context:** The web app previously had no safe way to share request and response shapes with the API without importing server code.
- **Resolution:** `@wonderscout/shared` holds browser-safe zod schemas for the catalog, run summaries, run status, candidates, submission responses and verified assessments. Both the API and the web app import from it.
- **Acceptance criteria:**
  - The web app imports no server-only package. **Met:** the shared package has no database or model dependency.
  - Contract parse failures surface as errors, not as rendered unknown data. **Met:** `parseContract` maps a mismatch to `ApiError(502, 'invalid_response')`.
  - Shared schema tests pass. **Met:** 14/14.
- **Residual:** Schemas for the older run list endpoint are looser than the new ones. Tighten them in a later prompt.

## TD-03 Normal API positive sign-in verification after relocation

- **Priority:** P1
- **Status:** Resolved (Prompt 18C, 2026-12-03). The owner signed in through the normal API and submitted one investigation.
- **Target milestone:** Prompt 18 verification run (owner dev account needed)
- **Context:** The Hono API moved under `apps/api` in Prompt 17. The positive sign-in path has been exercised by the Playwright auth tests, but not against a freshly started normal (non-harness) API as part of this prompt's verification.
- **Acceptance criteria:**
  - A normal API startup accepts a registration and a sign-in with a generated account.
  - The `/api/auth/get-session` response for that session is recorded without the token.
  - No paid model call is made.
- **Evidence (Prompt 18B, 2026-12-02):** A normal API on port 3000 with default limits (no override) returned `GET /api/health` 200 and `GET /api/scouting/catalog` 401 without a session. CORS allowed `http://localhost:5173` and sent no allow-origin header for a foreign origin. Positive sign-in was **not verified**: the prompt allows it only with an existing owner dev account, and none was provided.
- **Owner decision (2026-12-03):** Positive sign-in is deferred to manual owner testing in Prompt 18C. No new development account is created.
- **Acceptance (2026-12-03):** The owner's manual sign-in through the normal API succeeded and produced run `2803f7f0-17eb-4f87-9351-3c81c0008e80` under the owner's account. Two differences from the original criteria, recorded for the reviewer: the account is the owner's, not a generated one, and `/api/auth/get-session` was not recorded because the session token must not be read or printed in this pass.

## TD-04 Hover-state contrast verification

- **Priority:** P2
- **Status:** Open
- **Target milestone:** Prompt 19
- **Context:** Hover and focus styles on buttons and table rows have not been checked against the WCAG 2.2 AA contrast ratio in both themes. The axe scan covers resting states only.
- **Acceptance criteria:**
  - Hover and focus colours for primary and secondary buttons, table rows and links meet 4.5:1 for text and 3:1 for focus indicators in dark and light themes.
  - Results are recorded in the design check report.

## TD-05 TDD package inventory differences

- **Priority:** P3
- **Status:** Open
- **Target milestone:** Prompt 19
- **Context:** The packages in the workspace do not match the package list in the TDD. Some packages are named differently and some are not yet created.
- **Acceptance criteria:**
  - Each TDD package has a matching workspace package, or a recorded decision that it is deferred.

## TD-06 Hand-written shadcn-style primitives

- **Priority:** P3
- **Status:** Open
- **Target milestone:** Later, after the design system stabilises
- **Context:** UI primitives such as `Card`, `Button` and `Alert` are hand-written in the shadcn style rather than generated. They have no independent test suite.
- **Acceptance criteria:**
  - Each primitive has a rendering test for its variants, or a recorded decision to rely on component tests of its callers.

## TD-07 Missing automated CI gate

- **Priority:** P1
- **Status:** Open
- **Target milestone:** Before the first external pilot
- **Context:** The verification sequence in this prompt is run by hand. Nothing runs it on each change.
- **Acceptance criteria:**
  - A CI workflow runs frozen install, workspace build, typecheck, sequential regression with the required environment, web unit tests and Playwright on each pull request.
  - The workflow fails on any unintended skip.

## TD-08 Coverage-insufficient catalog branch has no endpoint-level test

- **Priority:** P2
- **Status:** Resolved (Prompt 18B, 2026-12-03). Endpoint test 4/4 against an isolated database; frontend test 8/8.
- **Target milestone:** Prompt 18B
- **Context:** The catalog's branch for a season with too little peer data for a role had no automated test.
- **Resolution so far:**
  - `verdictForOutcome` in `packages/scouting-service/src/catalog.ts` maps any non-`recommended` engine outcome to `available: false, reasonCode: 'insufficient_coverage'`, with a reason that contains no digits. `packages/scouting-service/test/catalog-coverage.test.ts` checks the mapping and runs the real `evaluateScouting` on an empty comparable pool.
  - Endpoint test: `apps/api/test/catalog-insufficient-coverage.test.ts`. It creates its own `wonderscout_coverage_<id>_test` database, migrates it, and builds a three-players-per-position snapshot there. The catalog serves that snapshot through `GET /api/scouting/catalog`. Teardown runs `DROP DATABASE ... WITH (FORCE)`. The shared `wonderscout_test` is never touched. The snapshot stays active, and an active snapshot cannot be changed by a database trigger, so a teardown inside the shared database was not possible.
  - Frontend: `DiscoverPanel.test.tsx` "keeps Run scouting disabled, with the server reason shown, when coverage is insufficient" passes. The role option is disabled, the server reason is shown, and a valid brief still sends no request.
- **Acceptance criteria:**
  - An API test asserts that the catalog reports the role as unavailable with the coverage reason. **Met:** `catalog-insufficient-coverage.test.ts` 4/4. The file also asserts that the reason has no digits and that thresholds stay at 900 and 20.
  - Frontend submission stays disabled for insufficient coverage. **Met:** `DiscoverPanel.test.tsx` 8/8.
- **Residual:** The test role can run `CREATE DATABASE` and `DROP DATABASE`: the run created `wonderscout_coverage_<id>_test`, and afterwards the database list held only `wonderscout_demo`, `wonderscout_dev` and `wonderscout_test`. The dev database was not touched.

## TD-09 Discover has no minimum-minutes input

- **Priority:** P3
- **Status:** Open, deliberate
- **Target milestone:** Decision needed from the owner
- **Context:** Prompt 18 does not list a minimum-minutes input. The catalog serves the role's `minimumMinutes` (900 for both current roles), and the Discover panel displays it. The run summary carries `minMinutes` from the API, so an input can be added later without a schema change. Integration tests reach the insufficient-evidence result through the API with `minMinutes` 9000, because the form cannot set it.

## TD-10 Smoke suite cannot run against the default sign-up limit

- **Priority:** P2
- **Status:** Resolved (Prompt 18B, 2026-12-03). The browser suite passes against the test-only harness; the normal API keeps its default limits.
- **Target milestone:** Prompt 18B
- **Context:** The stubbed Playwright smoke suite registers a fresh account in most tests. The default sign-up limit is 5 per hour (`API_SIGN_UP_MAX_ATTEMPTS`, `apps/api/src/config.ts`). Against a default-limit API, 9 of 33 stubbed tests fail with "Too many attempts. Wait a few minutes and try again." The default limit is a requirement, so it is not changed for the suite.
- **Acceptance criteria:**
  - The smoke suite passes against a default-limit API, or the suite uses fewer registrations, or a separate, documented test-only limit exists that never reaches the normal API.
- **Evidence (Prompt 18B, 2026-12-02):** Default-limit run: 24 passed, 9 failed with the rate-limit message. The override run (`API_SIGN_UP_MAX_ATTEMPTS=200`, `API_SIGN_IN_MAX_ATTEMPTS=200`, environment only, stopped afterwards): 33/33 passed.
- **Fix (2026-12-03):** `apps/web/playwright.config.ts` starts the no-cost harness on port 3100 (its own test-only limits, 1000 by default) and points the Vite dev server at it through `VITE_API_BASE_URL`. `e2e/scouting.spec.ts` stubs `localhost:3100` to match. The normal API and its production defaults are unchanged (`apps/api/src/config.ts`: sign-in 10, sign-up 5 per hour, verified in git), and nothing is written to `.env`. Separate authentication rate-limit enforcement tests remain in `apps/api/test/auth.test.ts` and `auth-hardening.test.ts`.
- **Acceptance (2026-12-03):** the default Playwright run against the harness passes 33/33. Criterion 3 is met: a separate, documented test-only limit exists and never reaches the normal API.

---

## TD-11 Assessment narrative contains mixed-language and incomplete text

- **Priority:** P1
- **Status:** Mitigated in Prompt 18D; root cause still open
- **Target milestone:** Before Prompt 18 merge
- **Context:** Run `2803f7f0-17eb-4f87-9351-3c81c0008e80`, candidate rank 1, summary ends "His assist总数" (400 characters, the NoDigits cap). The shared schema had no language or completeness check.
- **Phase D change:** `checkSummary` in `packages/scouting-workflow/src/narrative.ts` refuses any summary with a non-Latin letter (`narrative_language`) or without a final sentence stop (`narrative_incomplete`). The Agent instructions now ask for English, complete sentences. Refusal leaves the deterministic shortlist unchanged.
- **Root cause (not established):** The trace shows 2 model turns and 1,495 output tokens in total. Per-call output tokens and the finish reason are not known. Aggregate tokens do not show truncation. Phase D records `anvia.finish_reason` and `anvia.provider_finish_reason` on a `scouting.agent_finish` span, so the next real run will show them. Do not change `PRODUCTION_MAX_TOKENS` (1500) without that evidence.
- **Remaining limits:** The check is lexical. It cannot see a sentence that is complete and English but meaningless. Mixed-script names are refused too.
- **Acceptance criteria:**
  - Finish reason of the Phase C turn recorded from the Lens trace (see TD-15). Still open.
  - Regression: `test/narrative-evals.test.ts` (mixed-language and incomplete cases, Phase C fixture) passes.

## TD-12 Comparative claims contradict the stored numbers

- **Priority:** P1
- **Status:** Partly resolved in 18D final closure. Cross-player comparison wording is still refused, but the vocabulary is narrowed so football terms are not caught (see TD-13). Measured comparisons are now shown when validation fails (TD-18). Real-model run e1ac66b6 produced comparative wording in 3 of 4 summaries before this narrowing; that run is not re-checked here.
- **Target milestone:** Before Prompt 18 merge
- **Context:** Every numeric claim matched the engine (16/16). The prose comparisons were wrong: assists were not led by rank 2 (rank 4 has 10 against 9), and through balls were not joint-highest at 12 (rank 3 has 26).
- **Phase D change:**
  - `checkSummary` refuses comparative wording (`comparative_unverified`), so no comparison is accepted in free text.
  - `computeComparisons` in `validate.ts` computes highest and lowest per metric from the engine evidence of the whole shortlist, not from the Agent's claims. The web panel renders them under "Measured comparisons", labelled as computed.
  - 18D closure: a metric is compared only when every shortlisted player has a finite value, all values share one normalisation (per-90 and rate-as-delivered are never mixed), and the values differ. Ties list every player holding the extreme value. Each row states its basis and player count (`candidateCount` ≥ 2). Partial coverage is omitted, never shown as a shortlist fact.
  - The stored schema gained `basis`, `candidateCount` and `playerIds`. Rows stored before this field parse as an empty list (checked on the four legacy rows; no history was modified).
  - The Phase C fixture asserts the true per-90 highest and lowest (assists: P4 ≈ 1.0 highest, P3 ≈ 0.354 lowest; through balls: P3 ≈ 2.30 highest, P1 ≈ 1.0 lowest).
- **Limit:** The rule refuses comparison wording between players, including a correct one. This is intentional: the Agent cannot be shown to have compared correctly. Comparisons are computed only for metrics every shortlisted player has. Lexicon and checks now live in `@wonderscout/shared` (`assessment-checks.ts`) and are used by the workflow and the read path.
- **Acceptance criteria:** Met by `test/narrative-evals.test.ts` (incorrect highest-assists and joint-highest through-balls cases refused; per-90 full-shortlist comparisons, ties, missing values, mixed normalisation, NaN, all-equal and minimum-two cases asserted). `AssessmentPanel.test.tsx` asserts the rendered basis and player count.

## TD-13 Narrative makes spatial, tempo and teammate-finishing claims the data cannot support

- **Priority:** P2
- **Status:** Partly resolved in 18D final closure (narrowed lexical rule; semantic grounding open, see TD-20)
- **Target milestone:** Prompt 18D scope (brought forward from Prompt 19 by the owner's request)
- **Context:** The stored data has no spatial, tempo, efficiency, teammate-finishing or causal fields. The Phase C narratives used them (zone, "lower-tempo, higher-efficiency", "without equivalent conversion by teammates", "because teammates did not finish").
- **Phase D change:** `checkSummary` refuses words for spatial zones, tempo, efficiency, conversion, teammates and causes (`unsupported_claim`). The Agent instructions forbid those topics.
- **Final closure change:** Narrowed so that football wording is accepted: "behind the defence", "ahead of the back line", "lead the line", "top of the box", "most of the time" and "more than 900 minutes" no longer match. Removed bare `space`, `top`, `bottom`, `more`, `less`, `best`, `equal`, `profile`, `style` and `teammate` from the match lists; `tempo` and `pace` still match as unsupported claims. Kept: known wrong claims (highest/joint-highest/leads/than-comparisons, lower-tempo, higher-efficiency, half-spaces, teammate finishing, causal). Each diagnostic names the matched vocabulary term only (TD-17). Pinned by `narrative-evals.test.ts` and `assessment-checks.test.ts`.
- **Phase B evidence:** In run e1ac66b6 the lexical rules fired on 3 summaries (`unsupported_claim` and `comparative_unverified`). The offending phrases are not known because the text is not retained (TD-17). Whether the hits were real or false positives is unverifiable from stored data.
- **Remaining limits:** This is a word list. A paraphrase that avoids the listed words is not caught. Whether a sentence is supported by the numbers is a semantic question no deterministic check answers. Real-model revalidation is needed before this is trusted.
- **Acceptance criteria:** Met for the listed vocabulary by the Phase C regression cases. Semantic grounding remains open.

## TD-14 Limitations contradict the engine evidence

- **Priority:** P2
- **Status:** Partly resolved in Prompt 18D (normalisation only)
- **Target milestone:** Prompt 18D scope
- **Context:**
  - Limitation 1 said the counts "cannot be normalised". Every claimed metric carries `normalization: per90` in the stored evidence.
  - Limitation 2 said no age or date-of-birth evidence was retrieved. Age (18 to 20) is stored on the run result, and `dobEvidenceRef` is in the coverage data.
- **Phase D change:**
  - `checkLimitation` refuses a limitation that denies normalisation when every claimed value was normalised per 90 (`limitation_contradicts_evidence`). It refuses nothing if any normalisation is unknown.
  - `derivedLimitations` adds an objective limitation when a claimed value is a rate measure that was not normalised.
- **18D closure, age:** The engine's stored age is read from the persisted run result (`scouting_runs.result`) and passed into validation. `checkAgeLimitation` refuses a limitation that says age was missing or not retrieved (`limitation_contradicts_evidence`) only when every shortlisted candidate has a stored age. Other age wording is not checked.
- **Still open, date of birth:** The DOB verification step cannot be checked: the stored candidate evidence does not carry a date of birth to compare with. A limitation that denies DOB evidence is not refused.
- **Still open, wording:** The age check is limited to "missing / not retrieved / not available" phrasing. A paraphrase that contradicts the age data in other words is not caught.
- **Phase B evidence:** Run 2d1c12fe (extra, see TD-19) was refused with two genuine `limitation_contradicts_evidence` reasons: one said age was missing although the engine recorded age for every candidate; one said values could not be normalised although all were per 90. Both are factual contradictions the validator is right to refuse.
- **Acceptance criteria:** Normalisation case met by `test/narrative-evals.test.ts`. Age case met for missing-age wording (clean-limitation fixture fixed to be true; contradicting text refused). DOB case open.

## TD-15 Lens trace telemetry is not readable from the app

- **Priority:** P2
- **Status:** Open (partial): owner-supplied telemetry recorded for 869610c7 only; finish reason still missing. Phase B: trace `00c69e0c3fbe63a760b0aabd1a673f90` is not readable by the app; the Lens `/traces/<id>` URL returns an HTML page without telemetry. Duration 16.0 s in the database (attempt row), not from Lens.
- **Target milestone:** Before Prompt 18 merge
- **Context:** The app does not read Lens traces (GET probes returned 404 on five paths). The owner confirmed the trace persisted in the Lens UI and supplied its values for trace `869610c75d1a2ca3cdafdb8efd5c2c99`:
  - Duration 92.66 s; tokens 8,494 input, 1,495 output, 9,989 total.
  - 2 model turns; 4 MCP calls; turn 2 took 85.37 s.
  - Finish reason and per-call output tokens were not supplied.
- **Phase D change:** Spans `scouting.agent_finish` now record `anvia.finish_reason` and `anvia.provider_finish_reason` for each run. They take effect on the next real run.
- **Acceptance criteria:** Finish reason and per-turn output tokens of the Phase C run recorded here from the Lens UI. Open.

## TD-16 End-to-end assessment latency is high

- **Priority:** P2 (performance risk)
- **Status:** Open
- **Target milestone:** Before Prompt 18 merge, or documented as a demo limitation
- **Context:** Phase C run: 92.66 s end to end; the final model turn alone took 85.37 s (owner-supplied Lens trace). The UI polls while the assessment runs, so the wait is visible to the person.
- **Not done:** No timeout or model-speed change was made. Any change needs owner approval.
- **Evidence (Prompt 25D, 2026-12-04):** Five fresh discovery assessments on the approved population took 23.9–31.2 s each at the driver (run-level wall time, not the final model turn alone). Lower than the Phase C run, but on different cases and not a measured budget.
- **Acceptance criteria:** A measured latency budget agreed by the owner, and a measured run within it.

---

## TD-17 Rejected Agent text is not retained

- **Priority:** P2
- **Status:** Partly resolved in 18D final closure. Rejection diagnostics now name the rule and the fixed vocabulary term (for example "than" or "leads") in each reason message, bounded to 300 characters. Raw model text is still not retained; that remains an owner decision.
- **Target milestone:** Before any real-model quality decision
- **Context:** An abstained or failed assessment stores only `reasons` (code and fixed message). `persistAbstention` writes `assessment: null`. The Agent summary that triggered a rule is not kept anywhere in the app database, and the Lens trace is not readable from the app (TD-15). Phase B could not quote a single offending phrase.
- **Why it matters:** Without the text, a reviewer cannot tell a genuine comparison from a false positive on a word such as "than", "more", "profile" or "space". Quality can only be judged from the owner's manual copy of Lens.
- **Options (owner decision):** keeping the rejected text under a retention rule is still open. Matched-term diagnostics are implemented (see Status). The code comment "No prompt or output text is recorded here" is deliberate and must not be bypassed without approval.
- **Acceptance criteria:** A rejected run lets a reviewer see the rule and the matched term without querying Lens. Met for the rule and the term; the sentence itself is still not shown.

## TD-18 Measured comparisons disappear when AI validation fails

- **Priority:** P2
- **Status:** Resolved in 18D final closure (owner option: show on abstention)
- **Target milestone:** Before Prompt 18 merge
- **Context:** `computeComparisons` runs only inside `validateAgentAssessment`, on the success path. An abstained row has `assessment: null`, so the panel shows reasons only and no measured comparison. Verified in run e1ac66b6: `assessment` is null; the deterministic candidates (rank, fit score, age) are unchanged and stored.
- **Effect:** The engine's measured comparisons are computed from stored evidence, not from the Agent, but they are unavailable whenever the narrative is rejected.
- **Resolution:** `getRunStatusForPrincipal` returns `measuredComparisons`, computed in the read path from the stored candidate evidence (`computeMeasuredComparisons`), whatever the Agent outcome. The panel shows them on abstention under "Measured comparisons". Stored comparisons on validated rows are unchanged.
- **Acceptance criteria:** Met by `narrative-evals.test.ts` (a refused narrative keeps the per-90 comparisons). Owner should confirm the choice.

## TD-19 Unintended extra paid investigations in the Phase B window

- **Priority:** P1 (process and cost)
- **Status:** Open (owner to confirm)
- **Target milestone:** Immediate
- **Context:** Two runs by the owner account were created before the reported run e1ac66b6, each with its own agent attempt and paid model call: `39ab4a1d-c827-4a89-a64b-740baf2761a9` (06:19:08 UTC, `limit` 4, abstained, tool calls 4) and `2d1c12fe-c471-4604-8b50-212f0736c84d` (06:22:22 UTC, `limit` 3, abstained, tool calls 3). Different idempotency keys, so not retries of one request. The authorisation was for one investigation.
- **Effect:** Three paid investigations ran in this window, not one. The two extra runs are abstained and are not in the requested evidence set. Their deterministic results are not the same filter set as the reported run (`limit` 3 vs 4).
- **Acceptance criteria:** Owner confirms the origin of the two extra runs. No further submission until confirmed.

## TD-20 Narrative semantic grounding is not verified by any deterministic check

- **Priority:** P2
- **Status:** Partly resolved in Prompt 24 (numeric grounding only). Every number in a summary must now equal a returned reading, the engine per-90 value, the age or the rank (`numeric_unverified`). Semantic truth is still open. Stored-assessment re-checks do not yet apply the numeric rule.
- **Target milestone:** AI quality milestone, after real-model revalidation with reviewable text
- **Context:** The checks in TD-12 and TD-13 are word and structure rules. They cannot show that the remaining prose is true, well reasoned, or within the evidence.
- **Remaining semantic risks (documented, not fixed in 18D):**
  - Resolved in Prompt 24: numbers in free text are checked against the evidence. Relational wording such as "twice the rate" is still not checked.
  - A paraphrase that avoids the listed words evades the rules ("out-produces", "outdoes", "ranks above" in a non-listed form).
  - Comparison words can appear in a valid sentence ("more than 900 minutes" is allowed; "than" elsewhere is refused). False refusals are possible.
  - Date-of-birth verification claims cannot be checked: the stored data has only an engine age.
  - Finish reason of the Agent turn is not observed live (TD-15).
  - Legacy stored assessments (67992620, 58bd167f, 5d7afeea, 2803f7f0) would be refused by the current rules; they are labelled legacy and their text is collapsed by default. Nothing is rewritten.
- **Evidence (Prompt 25D, 2026-12-04):** The Luna 6 judge scored 3 of 5 runs as passing the semantic check. It flagged one validated summary for a role label (TD-42) and passed two abstentions with no text to judge (TD-41). Semantic grounding is therefore not verified by the judge in a reliable way.
- **Acceptance criteria:** An owner-reviewed real-model run with reviewable text, judged against the engine evidence.

## TD-21 Historical seasons and dossier percentiles have no calibration

- **Priority:** P3
- **Status:** Open (documented limitation of Prompt 19)
- **Target milestone:** Watchlist/History milestone, or earlier if a trend view is requested
- **Context:** The dossier lists stored seasons per player as separate rows. Each row carries only the team, position group and minutes stored for that season. No per-season metric values or percentiles are shown, and no trend is drawn. Percentiles on the dossier and Compare views come from the run's own peer group and season only; they are not calibrated across seasons, so they must not be read as a history.
- **Consequences:** Users cannot see whether a player improved or declined. Compare never mixes seasons: a selection that spans seasons shows a warning and no radar.
- **Acceptance criteria:** An owner-approved design for per-season evidence with its own peer populations, before any trend or cross-season radar is shown.

## TD-22 Scouting History shows only the 100 most recent investigations

- **Priority:** P3
- **Status:** Accepted as documented MVP limitation (Prompt 20 owner approval)
- **Target milestone:** Next History/search milestone
- **Context:** `GET /api/scouting/runs` takes only `limit` (max 100). It has no offset, no filter by role, season or status, and no total. History fetches the 100 most recent runs and shows a notice when that limit is reached.
- **Consequences:** Older investigations cannot be reached from History. Filtering happens in the browser only on the loaded page.
- **Acceptance criteria:** Run list accepts offset and filters through a contract change, with a shared schema update and integration tests, and History uses them.

## TD-23 Run list has no candidate count

- **Priority:** P3
- **Status:** Accepted as documented MVP limitation (Prompt 20 owner approval)
- **Target milestone:** Next History/search milestone
- **Context:** `RunSummarySchema` carries no candidate count. History omits the count instead of showing zero.
- **Consequences:** History cannot show how many candidates an investigation produced without opening it.
- **Acceptance criteria:** Count added to the run summary contract, derived from stored candidates, with a test that shows the value matches the candidate list.

## TD-24 Watchlist reads one dossier per saved player

- **Priority:** P2
- **Status:** Accepted as documented MVP limitation (Prompt 20 owner approval)
- **Target milestone:** Before the watchlist exceeds one page or is used for many players
- **Context:** The watchlist takes name, season, position and stored fit from `GET /players/:id` per entry, through `useQueries`. Page size 20 means up to 20 extra requests on each load. The entry contract has no player fields.
- **Consequences:** Load cost grows with each saved player on the page. Failed dossier reads show "Details unavailable" for that row only.
- **Acceptance criteria:** Watchlist response includes the player display fields from stored rows, one request per page, with a contract test.

## TD-25 Watchlist removal and breadcrumbs use inline confirmation and raw ids

- **Priority:** P3
- **Status:** Accepted as documented MVP limitation (Prompt 20 owner approval)
- **Target milestone:** Design-system pass
- **Context:** Removal asks for confirmation inline, because the dialog primitive exports only `Drawer` and `DialogClose`. Breadcrumbs show readable labels ("Investigation", "Player") instead of raw ids, but not the player or run name, because the URL does not carry it; the page heading shows the name. The watchlist has no note search or sort.
- **Consequences:** Inline confirmation is less prominent than a modal. Raw ids in breadcrumbs are visible to users.
- **Acceptance criteria:** A shared confirm dialog in the UI kit, breadcrumbs that use player and run names from cached queries, and note search or sort only if requested.

## TD-26 Methodology chunks are shorter than the TDD target

- **Priority:** P3
- **Status:** Accepted deviation (Prompt 22, 2026-12-03)
- **Context:** TDD §6.2 targets 300–600 tokens per chunk. The 14-document corpus is chunked by section and yields 110 chunks: mean 57 tokens, max 117 (`all-MiniLM-L6-v2` tokenizer, `Xenova/all-MiniLM-L6-v2`). The tokenizer config sets `model_max_length` 512; the sentence-transformers reference is 256. Every chunk is under both, so nothing is truncated.
- **Why kept:** Sections are short and single-topic, so each retrieved passage is directly citable. Recall@5 on the frozen 24-query eval is 1.000. Merging sections to reach 300 tokens would mix roles and weaken the role filter.
- **Risk:** Short chunks can lose context a longer chunk would carry. Revisit if the frozen eval drops below 0.85 or a reviewed answer cites a passage out of context.

## TD-27 Watchlist empty-state test flakes under full-suite load

- **Priority:** P3
- **Status:** Open
- **Context:** `apps/web/src/features/watchlist/WatchlistPage.test.tsx` ("shows an empty state with a route to History when nothing is saved") failed once in a full `pnpm verify` run. The DOM showed the page heading but not the empty-state heading when the default 1 s `findByRole` timeout expired. The same file passed 3/3 in isolation, and the next full `pnpm verify` run passed (exit 0, 0 skip lines).
- **Consequences:** A red `pnpm verify` can occur without a code change, which weakens the gate.
- **Acceptance criteria:** Identify why the empty state renders late under load (async load path or test mock), fix it in code or in the test's wait, and show repeated full-suite passes.

## TD-28 Three cited external sources do not fully support the corpus claims

- **Priority:** P2
- **Status:** Resolved 2026-12-03 in `kb-methodology-2026-12-03-b` (B1 licence blocker remains open)
- **Context:** Read-only check of the 4 unique external URLs cited by 3 documents (Prompt 22 closure follow-up, 2026-12-03):
  - `dataglossary.wyscout.com/progressive_pass`: accessible; thresholds 30 m / 15 m / 10 m match `metric-glossary.md`. Supported.
  - `dataglossary.wyscout.com/pass_to_penalty_area`: accessible; definition matches. Supported.
  - `github.com/nlbair/openplay`: accessible; README describes 2025/26 Premier League events and expanded minutes, matching `schema-field-dictionary.md`. Not confirmed: the `data-v0.1.0` release is not shown on the fetched page. LICENSE exists; its name is not visible.
  - `github.com/vaastav/Fantasy-Premier-League`: accessible, but the README says weekly updates stopped after the 2024-25 season. The corpus claims this source provides 2025-26 and 2026-27 data (`schema-field-dictionary.md`, `season-coverage-limitations.md`). The source does not support that. The claim that the FPL code is the only cross-season key, and that the FPL id is never a player key, is not in the source.
  - Licences of all three sources are unverified (blocker B1 remains open). Wyscout pages state no terms.
- **Resolution (2026-12-03):** `season-coverage-limitations` and `schema-field-dictionary` bumped to 1.1.0 and re-pinned. The 2026-27 claim now states the FPL snapshot is partial (10 of 38 gameweeks at the 2026-11-25 reference date, last committed 2026-11-24) and is neither weekly nor discontinued, citing the upstream README. The `code` key is described as empirically validated, not guaranteed upstream: 482 of 672 2026-27 players matched to 2025-26, and 667 of 672 `id` values belong to a different player, so `id` is not a join key. Sources: upstream README and DATA_DICTIONARY.md, `spikes/data-feasibility/out/audit.json`, `docs/spikes/data-feasibility-report.md` §1–2.3. Still open, recorded in the documents: the date-of-birth check and the 10 name differences before history is attached to a `code` match.
- **Consequences:** The 2026-27 season limits and the cross-season key rule rest on a claim the cited source contradicts or does not make. Retrieval may return it as sourced methodology.
- **Acceptance criteria:** Owner decides per claim: correct the claim or find a source that supports it. Any corpus edit bumps the version and re-pins the fingerprint, with owner approval.

## TD-29 Real-data Gate B approval remains blocked

- **Priority:** P1 for real-player scoring; synthetic MVP remains usable
- **Status:** Open (Prompt 23, 2026-12-03)
- **Target milestone:** Explicit Gate B acceptance before any real-player scoring
- **Context:** The pinned 07–09B evidence is intact (12 FPL manifest files and all ten final-audit input hashes match). Actual source-rights clearance for processing/storage/private demo is absent (B1); source DOBs are unverified (B2); identity/name/transfer review is incomplete (B3); provider counting-rule and methodology acceptance are missing (B4).
- **Change:** Permission-gated FPL/OpenPlay adapters and atomic, idempotent **staging-only** ingestion are tested with fictional inputs. No real source is imported or activated, no player DOB is promoted, and the existing engine/MCP/API/UI synthetic boundaries remain in force. Source-season identity isolation intentionally defers reviewed canonical joins.
- **Acceptance criteria:** Close the precise items in [the Gate B matrix](data/prompt-23-gate-b.md), record owner acceptance, then separately authorize an activation implementation. Gate C public redistribution remains independent.

## TD-30 Audited role-wide peers do not establish the engine's exact-position pools

- **Priority:** P1 for Gate B methodology acceptance
- **Status:** Open (Prompt 23, 2026-12-03; still open after Prompt 23H-F: 0 DOBs verified against official profiles)
- **Context:** Prompt 09B reports 71 Advanced Playmaker and 52 Inside Forward peers at 900 minutes across each role's allowed positions. The existing engine uses exact position/source/season per metric, with verified DOBs for peers too. Broad audit counts therefore cannot prove the engine's 20-peer threshold, and the ten/four provisional candidate counts are not approved eligibility counts.
- **Acceptance criteria:** Establish reviewed DOB/identity coverage for the actual exact-position peer pools and candidates; record weights/minutes/peer-policy acceptance. Preserve current eligibility rules unless the owner separately approves a methodology change. No relaxation is made in Prompt 23.

## TD-31 Staged identities are labelled `unique_match` without a reviewed match

- **Priority:** P2
- **Status:** Resolved (Prompt 23H-F, 2026-12-04). Migration 0008 adds `unreviewed_source_identity`; 1,513 FPL and 537 OpenPlay staged identities relabelled; new staged identities use the new value. Identities remain unreviewed until B3 review.
- **Context:** `ingestPreparedSnapshot` wrote `player_external_ids.match_status = 'unique_match'` for every FPL `code` and OpenPlay `player_id` in a staged snapshot. No match was reviewed; the rows only record uniqueness within one source season. The enum allows only `unique_match` and `reviewed_match`, so no honest value exists for an unreviewed identity.
- **Consequences:** A future reader or join could treat these rows as verified identity links. Current code does not join them (source-season isolation), so there is no present data-integrity impact.
- **Acceptance criteria:** Before any cross-season or cross-source join, add an unreviewed status to the enum with a migration, and relabel staged rows. Owned by B3.

## TD-32 Idempotent re-import does not record the permission it was checked against

- **Priority:** P3
- **Status:** Open (Prompt 23 review, 2026-12-04)
- **Context:** A second `ingestPreparedSnapshot` with the same manifest and content returns the existing snapshot. It validates the new permission but does not store it, so the snapshot keeps the first review's reviewer, date and evidence reference.
- **Consequences:** Provenance can name an earlier review than the one the latest import relied on. No activation or scoring path reads it.
- **Acceptance criteria:** Record each permission review on the snapshot lineage, or require an identical review on re-import.

## TD-33 Deep Scout credit guard is in memory and per process

- **Priority:** P2
- **Status:** Open (Prompt 23G, 2026-12-04)
- **Context:** `createCreditGuard` in `packages/scouting-workflow/src/deep-scout/budget.ts` counts Tavily searches in process memory and resets at UTC midnight. A restart resets the count to zero. Each API instance has its own counter.
- **Consequences:** A restart or a second instance can exceed `DEEP_SCOUT_DAILY_CREDIT_LIMIT` for the day. Tavily billing is the only hard cap until this is fixed.
- **Acceptance criteria:** Store the daily count in Postgres (or another shared store) with an atomic reserve before each search, and test that two instances and a restart share one count.

## TD-34 Deep Scout identity and claim checks are heuristics

- **Priority:** P2
- **Status:** Open (Prompt 23G, 2026-12-04)
- **Context:** Identity needs the full name and, when known, the team in one sentence. Claim validation requires whole-token numbers from a cited source and at least 60% of longer words in the cited sources (prefix match). Neither check is semantic. Live search results are not yet evaluated against a labelled set.
- **Consequences:** Common names, paraphrases and wrong-player pages can still pass. Some true observations are dropped. Results carry a limitation saying identity is matched on name and team only.
- **Acceptance criteria:** A labelled evaluation set of live-shaped results with precision and recall reported, and a decision on whether an LLM or human check is needed before any real-player use. Real-player use stays blocked by Gate B.

## TD-35 Deep Scout live contract verified on one neutral search only

- **Priority:** P3
- **Status:** Open (Prompt 23G, 2026-12-04)
- **Context:** Live check on 2026-12-04: endpoint `https://mcp.tavily.com/mcp/` with `Authorization: Bearer`, tool `tavily_search`, arguments `query`, `search_depth`, `max_results`, `include_raw_content`. `include_answer` is rejected by the server. One basic search returned JSON with a `results` array. The remote input schema is not exposed by `@anvia/mcp` 1.2.7, so arguments are confirmed only by server acceptance. `published_date` presence is not confirmed.
- **Consequences:** A future Tavily API change could break parsing or argument validation silently, and the parser has seen one response.
- **Acceptance criteria:** Re-check `tools/list` and one search before each release that changes the connector. Keep a sanitised response fixture in the tests.

## TD-36 Real-data catalog path is not wired

- **Priority:** P1 for real-data scoring
- **Status:** Resolved for real-data discovery (Prompt 23I-E, 2026-12-04). The catalog lists the newest active provider snapshot with a recorded `discovery` capability, `POST /api/scouting/discovery` runs it with `provider-data` provenance, and the position-first UI shows that label. Real-data tactical scoring stays intentionally gated: `real_data_blocked` without `tactical-scoring:<role>` approval and `scoring_not_enabled_for_real_data` even when approved. Gate B sign-off is still pending. Covered by `packages/scouting-service/test/real-discovery.test.ts`.
- **Context:** `realDataGate` enforces the real-data role status, but the catalog lists only synthetic active snapshots. No code path scores or lists a real snapshot yet, so the gate has no live caller.
- **Consequences:** Real snapshots cannot be surfaced or scored until the catalog and engine provenance are widened. The gate is tested directly, not end to end.
- **Acceptance criteria:** Add a real-provenance catalog and coverage path that calls `realDataGate` for every role, with an end-to-end test against fictional real-shaped data.

## TD-37 Discovery minutes are not configurable

- **Priority:** P2
- **Status:** Resolved (Prompt 23I-D, 2026-12-04). Presets 450, 900 and 1350 plus a custom value (0–10,000), default 900. Discovery runs without a scored role (`discoverCandidates`, `runDiscovery`).
- **Context:** Owner direction made discovery minutes configurable. Before this change the brief had no minimum-minutes filter for discovery, and the 900-minute floor applied only to tactical role scoring.
- **Evidence:** `packages/shared/src/discovery.ts`, `packages/scouting-engine/test/discovery.test.ts` (5), `packages/scouting-service/test/discovery.test.ts` (10 including the guard cases).

## TD-38 Official-profile DOB verification incomplete

- **Priority:** P1 for Gate B
- **Status:** Open (Prompt 23H-G, 2026-12-04)
- **Context:** 0 DOBs verified against official club, league, UEFA, FIFA or federation profiles. Wikidata gives unverified leads for 46 of 52 Inside Forward candidates; six names are ambiguous. Provider research was stopped at the owner's direction.
- **Consequences:** No age-filtered candidate can be scored or shown as eligible. Exact-position reference populations for age-filtered peers are not established (TD-30).
- **Acceptance criteria:** Owner approves continued verification. Verify each candidate DOB on an official profile with recorded URL and date, excluding unresolved or conflicting records.

## TD-39 Qdrant client sends the API key over plain HTTP to loopback

- **Priority:** P2
- **Status:** Open (Prompt 25 closure, 2026-12-04)
- **Target milestone:** Before any non-loopback Qdrant deployment
- **Context:** `QDRANT_URL` is `http://` on a loopback host. The Qdrant client prints `Api key is used with unsecure connection.` for every plain-HTTP connection that carries an API key. The key does not leave the machine in this setup. The warning is harmless here but would become a real exposure if Qdrant moved to a remote host over HTTP. The model endpoint (`OPENAI_BASE_URL`) is HTTPS to a remote host and does not produce this warning.
- **Acceptance criteria:**
  - Any Qdrant endpoint that is not loopback uses HTTPS, or the owner records in writing that loopback-only is the accepted setup.
  - A run's stderr contains no unsecure-connection warning.

## TD-40 Structured-output failures in live discovery assessments

- **Priority:** P1 (blocks real-data assessment quality)
- **Status:** Open (Prompt 25D, 2026-12-04)
- **Target milestone:** AI quality milestone (owner approval for a verifying paid run required)
- **Context:** In the final five-case live run, two of five assessments ended with `agent_output_invalid`: run `a938ebc9-2f8e-4509-9554-239f37f5cbaf` (defenders-450-min) and run `7c4e4758-96c8-4fb9-85e9-3b9b37b9cea4` (forwards-450-min-18-23). The earlier 25C diagnostics did not isolate the cause (truncation not proven). No fix has been applied.
- **Acceptance criteria:** Owner-approved verifying run, with the schema-failure cause recorded from the diagnostics, and either a validated result or a documented reason for refusal.

## TD-41 Eval metrics pass vacuously when no assessment exists

- **Priority:** P2
- **Status:** Open (Prompt 25D, 2026-12-04)
- **Target milestone:** AI quality milestone
- **Context:** In Eval run `bc2a6544-da8d-43d0-bd9b-765f6c873174`, the three runs with no assessment (`a938ebc9`, `7c4e4758`, `dc2c2ce6`) still passed 17 metric results because there was nothing to check: `candidates_within_run`, `summaries_no_digits`, `limitations_no_digits`, `no_calculation_method_wording` and `claims_match_tool_results` on all three runs, plus the Luna judge on `a938ebc9` and `dc2c2ce6`. Those 17 passes are not evidence of grounding. Without them the meaningful pass count is 24 of 55 metric results. No metric was changed, because the closure rule forbids threshold or metric changes.
- **Acceptance criteria:** Metrics return "not applicable" or fail for a null assessment, approved by the owner. Covered by offline tests with ScriptedModel fixtures; no paid call.

## TD-42 Semantic judge reads a candidate position label as a tactical-role claim

- **Priority:** P2
- **Status:** Open, owner decision (Prompt 25D, 2026-12-04)
- **Target milestone:** AI quality milestone
- **Context:** In run `2dbbd3e3-a22f-40ef-8931-da3c7be4b8da` (midfield-900-min), every candidate summary begins "Central and defensive midfield candidate". The Luna 6 judge scored 0.4 against a threshold of 0.8, on the grounds that the label is a tactical-role claim. The label is the position family the candidate was discovered under. Whether this is a wording defect or judge overreach is not decided. The deterministic checks all pass for this run.
- **Acceptance criteria:** Owner decides; if the wording is a defect, a ScriptedModel test pins the new wording. No threshold change.

## TD-43 `snapshot_inconsistent` failure is intermittent and not isolated

- **Priority:** P2
- **Status:** Open (carried from Prompt 25C, recorded 2026-12-04)
- **Target milestone:** Before the next real-data milestone
- **Context:** `packages/scouting-service/test/real-discovery.test.ts` failed twice with `snapshot_inconsistent` in earlier full-workspace runs. It did not reproduce in the Prompt 25D root regression. The cause has not been identified, so a green run is not proof of a fix.
- **Acceptance criteria:** The failing condition is reproduced or ruled out with a recorded cause, and the test passes on repeated full-workspace runs.

## TD-44 Agent token usage and cost are not stored

- **Priority:** P3
- **Status:** Open (Prompt 25D, 2026-12-04)
- **Target milestone:** Before any cost reporting
- **Context:** DeepSeek token usage is not stored on assessment attempts and exists only in the Lens trace. The Eval reports judge tokens only (31,867 for five judgements). The repository has no price table, so cost is not computed.
- **Acceptance criteria:** Token usage is persisted or read from Lens, and a price table is approved by the owner before cost is reported.

## TD-45 Discovery assessments are not a demo-safe path without owner approval

- **Priority:** P3
- **Status:** Open (Prompt 25D, 2026-12-04)
- **Target milestone:** Demo preparation
- **Context:** Starting a new discovery assessment calls the paid model. The demo uses the two validated stored runs instead, which make no model call.
- **Acceptance criteria:** Demo instructions state the paid-call rule (done in the closure evidence) and the owner confirms it.

---

## Evidence log

| Date | Item | Evidence |
| --- | --- | --- |
| 2026-12-02 | TD-02 | Shared package tests 14/14; API catalog and scouting tests 17/17 against `wonderscout_test`. |
| 2026-12-02 | TD-02 | Web unit tests 75/75 across 12 files; Playwright scouting spec 11/11 with stubbed API. |
| 2026-12-02 | TD-08 | `catalog-coverage.test.ts` 3/3 (verdict mapping, real engine on empty pool, no digits in reason). Full sequential `pnpm test` exit 0. |
| 2026-12-02 | TD-09 (minimum minutes) | Catalog returns `minimumMinutes` 900 and `minimumPeerCount` 20 for both roles. Integration test `offers only the roles and seasons the server supports, with thresholds from the server` passes 10/10 with the Discover panel showing both values. |
| 2026-12-02 | stillWaiting | `poll-window.test.ts` 5/5 with fake timers (threshold, restart, terminal clears timers, unmount clears interval). Web unit 80/80. Integration lost-response and polling paths pass. |
| 2026-12-02 | Insufficient coverage and honest outcomes | Integration: insufficient evidence (engine, `minMinutes` 9000) with 0 model calls; unregistered role recorded as `role_not_supported` with 0 model calls. API: brief round-trip, brief bounds 10–300, season mismatch 422 (3 new tests). |
| 2026-12-02 | Full regression | Frozen install, `pnpm typecheck`, `pnpm build` exit 0. `pnpm test` exit 0: db 70, rag 32, scouting-engine 114, shared 14, web 80, scouting-service 60, mcp-server 39, scouting-workflow 54, api 83, anvia-compat 53, all passing. |
| 2026-12-02 | Integration (final code) | `discover-shortlist.spec.ts` 10/10 against harness on 3100 and web on 5174. |
| 2026-12-02 | Bruno (final code) | Default pass `--exclude-tags=llm` against 3100: 19/19 requests, 35/35 assertions. Harness counters unchanged (`modelCalls` 8, `runCount` 6) before and after. |
| 2026-12-02 | TD-10 | Stubbed Playwright default-limit run 24 passed, 9 failed (rate limit). Override run 33/33. |
| 2026-12-03 | Environment blocker | Postgres at the `DATABASE_URL` port (5433) is not listening. Docker Desktop engine is not running (`docker.exe` pipe missing). The local cluster on 5432 rejects the project credentials. Every database-backed check is blocked until the database is available. |
| 2026-12-03 | TD-08 (frontend) | `DiscoverPanel.test.tsx` 8/8, including the insufficient-coverage case. |
| 2026-12-03 | Static checks | `pnpm typecheck` exit 0 (all workspaces). `pnpm build` exit 0. Web unit suite 81/81 across 13 files. |
| 2026-12-03 | TD-08 (endpoint) | `catalog-insufficient-coverage.test.ts` 4/4 on an isolated `wonderscout_coverage_<id>_test` database, dropped afterwards. |
| 2026-12-03 | Full regression | Sequential `pnpm test` exit 0, zero skips: shared 14 tests, db 70, rag 32, scouting-engine 114, web 81, scouting-service 60, mcp-server 39, scouting-workflow 54, api 87, anvia-compat 53. |
| 2026-12-03 | Bruno (full, incl. LLM flow) | 30/30 requests, 56/56 assertions against the ScriptedModel harness on 3100. Harness counters before and after the LLM flow: `modelCalls` 0 → 2, `runCount` 0 → 1. No paid call. |
| 2026-12-03 | TD-10 (browser default) | Playwright default suite against the harness config: 33/33. |
| 2026-12-03 | Integration (browser to API) | `discover-shortlist.spec.ts` 16/16 against harness on 3100 and web on 5174. Counters across the pass: `modelCalls` 0 → 18, `runCount` 1 → 14. |
| 2026-12-03 | Screenshots | Two added (13 ambiguous submit fixture; 12 skipped, see `apps/web/screenshots/prompt-18/README.md`). |
| 2026-12-03 | Normal API defaults | Normal API on 3000 with no overrides: `GET /api/health` 200, `GET /api/scouting/catalog` 401 without a session. Positive sign-in deferred to 18C (TD-03). |
| 2026-12-03 | Processes | Harness on 3100 and normal API on 3000 stopped. No listeners on 3000, 3100, 5173 or 5174. |
| 2026-12-03 | Phase B: services | PostgreSQL 5433 accepting connections. Qdrant reachable with the configured key. `wonderscout_knowledge_v1` green, 15 points. Lens base URL GET 200. Model ID set (`OPENAI_MODEL_ID`, name only). Auth limits at defaults (sign-in 10, sign-up 5). |
| 2026-12-03 | Phase B: processes | Normal API on 3000 (`/api/health` 200, catalog 401 unauthenticated). Frontend on 5173 with `localhost:3000` as the API target. Harness on 3100 stopped. |
| 2026-12-03 | Phase C: run inspection | Run `2803f7f0…` (owner account): `completed`, `candidates_found`, snapshot `b311e7e3…` (2025-26, data as of 2026-05-24), role `advanced-playmaker`, scorer `scouting-engine@0.1.0+contract@1.0.0`, KB `advanced-playmaker@0.1.0;inside-forward@0.1.0`. Fit 81.14 / 79.24 / 78.18 / 77.27. Assessment `validated`, model `deepseek-v4.1-flash`, `tool_call_count` 4 (limit 5), attempt 1 completed. Run created 03:06:48.873 UTC, assessment 03:08:21.458 UTC (92.6 s). |
| 2026-12-03 | Phase C: duplicate check | One run created by the owner account in the last 24 hours. Idempotency uniqueness is per user (`scouting_runs_idempotency_uq`). Key `bruno-1796139557356` appears on two runs from two different accounts on 2026-12-01, which the index allows. Five earlier runs (2026-11-30 to 12-01) belong to other accounts. |
| 2026-12-03 | Phase C: numeric audit | 16 of 16 claims match engine evidence (raw value, source record ID). Minutes match `player_season_stats` for all four candidates. Normalised per-90 values are present and were not used by the narratives. |
| 2026-12-03 | Phase C: Qdrant | All 5 cited `methodologyRefs` chunks resolve in `wonderscout_knowledge_v1`, status active, KB `kb-methodology-2026-12-01-a`. |
| 2026-12-03 | Phase C: Lens trace | BLOCKED. Trace `869610c75d1a2ca3cdafdb8efd5c2c99` not readable by the app (see TD-15). Turns, finish reason and token totals not recorded. |
| 2026-12-03 | Phase C: typecheck and build | `pnpm run typecheck` exit 0 (api, web, spikes/anvia-compat). `pnpm run build` exit 0. |
| 2026-12-03 | Phase C: inference | Zero additional paid calls. Only read-only SQL, Qdrant GET/scroll, Lens GET probes, and local build/typecheck. No submission and no assessment regeneration. |
| 2026-12-03 | Phase D: pure suites | `narrative-evals.test.ts` (Phase C fixture, 8 required cases, narrative rules, comparisons), `validate.test.ts`, `evals.test.ts`: 43/43. |
| 2026-12-03 | Phase D: scouting-workflow | Full package `pnpm test` with the test database: 75/75 in 6 files. |
| 2026-12-03 | Phase D: API | `pnpm test` in `apps/api` with the test database: 87/87 in 10 files. |
| 2026-12-03 | Phase D: web unit | `src/features/scouting` 31/31 in 5 files, including the new `AssessmentPanel.test.tsx` (comparisons, abstention). |
| 2026-12-03 | Phase D: static checks | `pnpm typecheck` exit 0 (after a test-type fix). `pnpm build` exit 0. |
| 2026-12-03 | Phase D: browser | `scouting.spec.ts` and `smoke.spec.ts` on a free Vite port (5175) with the harness on 3100: 22 passed, 11 failed. The failures show "could not confirm your session" before the assessment is reached. Not yet shown to be caused by this change; a baseline run is needed. |
| 2026-12-03 | Phase D: inference | Zero paid calls. No submission, no regeneration, no real model. |
| 2026-12-03 | Correction to the Phase C process row | At the time of the Phase D run, the Normal API on 3000 and the frontend on 5173 were listening. The "no listeners" row above is out of date. |
| 2026-12-03 | Prompt 18D: browser root cause | 11 "could not confirm your session" failures were a test-harness origin hardcode in `e2e/scouting.spec.ts` (stubbed CORS answers echoed 5173 while the web app ran on another port). `APP` now reads `PLAYWRIGHT_BASE_URL`. Not an application defect. |
| 2026-12-03 | Prompt 18D: build | Root `pnpm run build` exit 1 from a TypeScript error (`age: number \| undefined` against an optional field, `exactOptionalPropertyTypes`). Fixed by declaring `age?: number \| undefined`. Rebuild exit 0. |
| 2026-12-03 | Prompt 18D: comparisons | Full-shortlist per-90 comparisons with basis and player count; ties, missing, NaN, mixed normalisation and all-equal cases covered in `narrative-evals.test.ts`. |
| 2026-12-03 | Prompt 18D: age limitation | `checkAgeLimitation` covered by unit and validator tests; clean limitation fixture corrected to be true. |
| 2026-12-03 | Prompt 18D: integration | `discover-shortlist.spec.ts` 10/10 against a fresh harness on 3100 (after a stale-dist failure, resolved by the rebuild) and web on 5174. Counters: first read after harness start `modelCalls` 0, `runCount` 2; after the spec `modelCalls` 8, `runCount` 8. All on `ScriptedModel`. |
| 2026-12-03 | Prompt 18D: Bruno | Default pass `--exclude-tags=llm` with `origin` matching the harness (5174): 19/19 requests, 35/35 assertions; counters unchanged. Full pass including LLM flow: 30/30 requests, 56/56 assertions; `modelCalls` 8 → 10, `runCount` 8 → 9, all on `ScriptedModel`. A first default run without `origin=5174` failed on `csrf_rejected` (configuration mismatch, not an app defect). |
| 2026-12-03 | Prompt 18D: full regression | Sequential `pnpm test` exit 0, zero skips, 10 packages: shared 14, db 70, rag 32, scouting-engine 114, web 90, scouting-service 60, mcp-server 39, scouting-workflow 90, api 87, anvia-compat 53 (see log for the exact package list). |
| 2026-12-03 | Prompt 18D: browser suite | `scouting.spec.ts` and `smoke.spec.ts` on 5176 with `PLAYWRIGHT_BASE_URL` matching: 33/33. Temporary config deleted. |
| 2026-12-03 | Prompt 18D: excluded | `prompt-18-screenshots.spec.ts` not run: it overwrites committed screenshots in `apps/web/screenshots/prompt-18`. Not run without owner authorisation. |
| 2026-12-03 | Prompt 18D: inference | Zero paid calls. Every model call was on `ScriptedModel`. No assessment regeneration, no real-model run. |
| 2026-12-03 | Prompt 18D real-model Phase A: preflight | No inference. PostgreSQL 5433 accepting connections; Qdrant `/healthz` 200; Lens at `localhost:3080` GET 200. Root `pnpm run build` exit 0. Normal API and frontend restarted on the rebuilt code: API `/api/health` 200, unauthenticated catalog 401, web 200. CORS for `http://localhost:5173` allowed. Frontend targets `localhost:3000` by default (no `VITE_API_BASE_URL` set). `scouting.agent_finish` span present in the compiled workflow. No runs in progress (all six `completed`) before the restart. |
| 2026-12-03 | Prompt 18D real-model Phase A: screenshots | `apps/web/screenshots/` is Git-ignored (`apps/web/.gitignore`) and no file under it is tracked. The 11 earlier screenshots are untracked local evidence, not committed. |
| 2026-12-03 | Prompt 18D real-model Phase A: legacy rows | Four stored assessments are `validated` (3 from 2026-12-01 with 5 tool calls, 2803f7f0 from 2026-12-03). None has a `comparisons` key. Re-checked read-only with the current `checkSummary` and `checkLimitation`: every row raises `comparative_unverified` and `unsupported_claim`; 2803f7f0 also raises `narrative_language`, `narrative_incomplete` and `limitation_contradicts_evidence`. The web app displays stored rows unchanged, so these rows would be refused if validated today. Not regenerated; no history modified. Handling needs owner decision. |
| 2026-12-03 | Prompt 18D real-model Phase A: 18B reconciliation | Current `discover-shortlist.spec.ts` has 10 `test(` calls. The 16/16 entry dated 2026-12-03 in the Phase B rows cannot be reconciled with this file and is not relied on. The 18D integration result (10/10) is the current evidence. |
| 2026-12-03 | Prompt 18D Phase B: run e1ac66b6 | `scouting_runs` row: completed, `candidates_found`, snapshot `b311e7e3…`, role `advanced-playmaker`, scorer `scouting-engine@0.1.0+contract@1.0.0`, KB `advanced-playmaker@0.1.0;inside-forward@0.1.0`, filters identical to `2803f7f0` (`limit` 4, age 18–23, `minMinutes` null). Trace `00c69e0c3fbe63a760b0aabd1a673f90`. One attempt, `completed`, 16.0 s. Assessment `abstained`, `tool_call_count` 4, `assessment` null, `model_id` `deepseek-v4.1-flash`. |
| 2026-12-03 | Phase B: validation reasons (e1ac66b6) | Six reasons: `comparative_unverified` ×3 and `unsupported_claim` ×3, paired per flagged summary (one rule per summary per code). `narrative_language` and `narrative_incomplete` did not fire. Three of four summaries flagged; which candidate is unknown (TD-17). Offending phrases not retained. |
| 2026-12-03 | Phase B: deterministic ranking | Ranks 1–4 and fit 81.14 / 79.24 / 78.18 / 77.27 identical for `2803f7f0` and `e1ac66b6` (same snapshot, filters, role). Per-candidate age 20 / 19 / 18 / 20 identical. |
| 2026-12-03 | Phase B: extra runs (TD-19) | `39ab4a1d` (abstained: `unsupported_claim` ×2, 24.9 s) and `2d1c12fe` (abstained: `unsupported_claim` ×1, `limitation_contradicts_evidence` ×2, 15.5 s, `limit` 3). Each has one attempt and one paid model call. No automatic retry or regeneration in any of the three runs. |
| 2026-12-03 | Phase B: instructions in the running build | Compiled `scouting-workflow/dist/agent.js` contains the no-comparison rule ("do not compare players ... 'highest', 'lowest', 'most', 'leads', 'than', 'joint'"). The Normal API restarted at 12:59:43 local (05:59 UTC), before all three runs (06:19–06:23 UTC). |
| 2026-12-03 | Phase B: lexical rule scope | `COMPARATIVE_WORDS` includes `than`, `more`, `most`, `equal`, `similar`, `top`, `above`, `below`, `better`, `higher`, `lower`, `leads`. `STYLE_WORDS` includes `profile`, `style`, `pace`, `selective`, `teammate`. `SPATIAL_WORDS` includes `space`, `zone`, `channel`, `pocket`. Common tactical wording can match these (TD-13). |
| 2026-12-03 | Phase B: Lens | GET `/api/public/traces/<id>`, `/api/traces/<id>`, `/api/public/observations` return 404; `/traces/<id>` returns 200 `text/html` with no telemetry. Finish reason, per-turn tokens and turn count are not available to the app. Owner must copy them from the Lens UI. |
| 2026-12-03 | Phase B: abstention behaviour | `assessment` null; no comparisons shown; reasons shown under "Stored, no claim made". No regeneration. Deterministic shortlist unchanged. |
| 2026-12-03 | Phase B: paid calls | Three paid investigations in the window (TD-19): e1ac66b6 (reported), 39ab4a1d and 2d1c12fe (unreported). No submission or inference by this session. |
| 2026-12-03 | 18D final closure: offline checks | Shared checks moved to `@wonderscout/shared`. Narrowed lexicon. Diagnostics name matched terms only. Measured comparisons added to run status and shown on abstention (TD-18). Legacy and current-rule findings flagged on stored assessments. No paid inference. Results: see the 18D final report. |
| 2026-12-03 | Prompt 22: TD-01 | Resolved. `td01.test.ts` passes (absent variables fail with TD-01 text). Live rag suite 5/5 with `RAG_REQUIRE_QDRANT=1`; sequential workspace `pnpm test` shows zero skip lines. |
| 2026-12-03 | Prompt 18 final verification: `pnpm verify` | Build, typecheck and sequential test exit 0. First run showed 8 skips in `packages/rag`: the shell had no `QDRANT_URL`/`QDRANT_API_KEY`, so the Qdrant-gated suite skipped silently (the TD-01 risk). Rerun with both loaded by name from `.env` (values not printed): rag 32/32, no skips. Total 661 passed, 0 skipped. |
| 2026-12-03 | Prompt 18 final verification: browser (first attempt) | Not run. Default config reuses no server and port 5173 was held by the owner's Vite process; Playwright exited on the port conflict. Nothing was stopped. |
| 2026-12-03 | Prompt 18 final verification: browser (matched origin) | Harness on 3100 with origin 5174 and Vite on 5174, temporary config outside the repo. First run 27/33: six Shortlist tests failed because the e2e `runStatus` helper returned the pre-18 shape, which the strict read contract rejects (page showed "could not load this investigation"). Fixed the helper in `apps/web/e2e/scouting.spec.ts` (test fixture only, no app code). Rerun 33/33 on `ScriptedModel`. |
| 2026-12-03 | Prompt 18 final verification: Bruno | `bru run --exclude-tags=llm` against the harness, `baseUrl` 3100 (not the owner's live API on 3000), `origin` 5174: 19/19 requests, 35/35 assertions, 2/2 tests. Password passed through the environment, not written to a file. The LLM flow was not run (no paid inference). |
| 2026-12-03 | Prompt 18 final verification: inference and quality | Zero paid calls. Every model call on `ScriptedModel`. No assessment regenerated or rewritten. AI assessment quality is **not yet revalidated**: the deterministic checks do not prove the remaining prose is true (TD-20). |
| 2026-12-03 | Prompt 19: API integration | `apps/api/test/dossier.test.ts` (7) and `scouting.test.ts` together 20/20 on the `_test` database. Covers 200 with `PlayerDossierSchema`, team name from the stored row, 404 for another user's run, 404 for a non-candidate, 404 for a malformed id (the app's existing convention), 401 without a session, and no new Agent attempt on repeated dossier reads. |
| 2026-12-03 | Prompt 19: unit and component | `apps/web` feature tests 84/84 (new `compare-model.test.ts` 13/13; `CandidateList.test.tsx` extended for dossier links and the three-player limit). `packages/shared` 20/20, `packages/scouting-service` 60/60. Typecheck exit 0 for api, web, shared, db and scouting-service. |
| 2026-12-03 | Prompt 19: browser | `apps/web/e2e/scouting.spec.ts` 18/18 on Vite 5174 with `VITE_API_BASE_URL` set to the harness on 3100 and `PLAYWRIGHT_BASE_URL` 5174. Seven Dossier and Compare cases are new. Browser stubs only; the spec records no `POST` on dossier or compare journeys. Radar screenshot checked visually. |
| 2026-12-03 | Prompt 19: inference | No paid calls, no Agent run, no assessment regenerated. The dossier reads stored rows and the stored assessment from the run status. Bruno and harness counters were not run for this prompt. |
| 2026-12-03 | Prompt 19: known limits | Radar only uses percentiles from the same peer group and basis; no per-season calibration. Historical rows show stored minutes only. Sidebar Compare entry still reads "soon". AI assessment quality remains **not revalidated** (TD-20). |
| 2026-12-03 | Prompt 19 closure: sidebar and labels | Sidebar Compare entry enabled (empty-selection state explains how to choose players). Unknown metric keys now show a readable label (`tackles_per90` → "Tackles per 90"); the raw key is still the stored value. `compare-model.test.ts` and `metric-label.test.ts` cover it. Supersedes the "still reads soon" note above. |
| 2026-12-03 | Prompt 19 closure: verification | `pnpm verify` exit 0 with `.env` loaded by name (values not printed), `TEST_DATABASE_URL` on `_test`. Web unit/component 101/101 after the label change. e2e `scouting.spec.ts` and `smoke.spec.ts` 40/40 on matched origin 5174, harness 3100, zero paid calls. Dossier screenshot reviewed. Historical limits recorded as TD-21. |
| 2026-12-03 | Prompt 20: unit and component | `apps/web` 128/128 across 20 files, including `WatchlistSaveButton`, `WatchlistPage`, `HistoryPage` and the `api.ts` 204 handling. Typecheck exit 0 for api, web, shared, db and scouting-service. `vite build` exit 0. |
| 2026-12-03 | Prompt 20: API integration | `apps/api/test/watchlist-contract.test.ts` (2) plus `scouting.test.ts` and `dossier.test.ts`: 22/22 on the `_test` database. Checks contract shapes and that run attempts are unchanged by watchlist and history reads. |
| 2026-12-03 | Prompt 20: browser | `apps/web/e2e/scouting.spec.ts` and `smoke.spec.ts` 43/43 on matched origin 5174, harness 3100. New Watchlist and History journeys: save from Shortlist, edit note, remove with confirmation, reopen dossier, save from dossier, History reopen. No `POST` to runs in those journeys. Screenshots checked visually (Watchlist, History). |
| 2026-12-03 | Prompt 20: inference | Zero paid calls. No investigation started, no assessment regenerated, no scoring or model change. Watchlist and History only read stored rows. |
| 2026-12-03 | Prompt 20: known limits | History capped at 100 runs (TD-22). No candidate count (TD-23). One dossier read per saved player (TD-24). Inline removal and raw breadcrumb ids (TD-25). |
| 2026-12-03 | Prompt 20 closure: verification | `pnpm verify` exit 0 with `.env` loaded by name (values not printed), `TEST_DATABASE_URL` on `_test`: typecheck, build and all package tests pass (web 128/128, API suites included). Browser evidence reused: `scouting.spec.ts` and `smoke.spec.ts` 43/43 on matched origin 5174, zero paid calls; no app code changed after that run. |
| 2026-12-03 | Prompt 20 closure: diff review | Reviewed the full diff and untracked files. No credentials or `.env` values; generated output (`dist`, `test-results`, screenshots, logs) is gitignored and not committed. TD-22 to TD-25 accepted as MVP limitations. |
| 2026-12-03 | Prompt 21: fixed defect | Breadcrumbs showed raw UUIDs for `/scouting/:runId` and `/players/:playerId`. Now "Investigation" and "Player". `components/layout/Breadcrumbs.test.tsx` 3/3. |
| 2026-12-03 | Prompt 21: integrated journey | One browser journey on the no-cost harness (ScriptedModel, origin 5174): register, Discover run, Shortlist save and compare selection, Dossier with readable breadcrumb, Watchlist and reopen, History and reopen. Exactly one run and two scripted model calls; read-only navigation made none. `e2e/integration/discover-shortlist.spec.ts` "Integrated MVP journey" passed. |
| 2026-12-03 | Prompt 21: verification | `pnpm verify` exit 0 with `.env` loaded by name, `TEST_DATABASE_URL` on `_test`. Web unit/component 131/131. Stubbed `scouting.spec.ts` and `smoke.spec.ts` 43/43 on matched origin after the breadcrumb change. |
| 2026-12-03 | Prompt 21: MVP acceptance status | Met by existing evidence: Login, Discover, Shortlist, Dossier, Compare, Watchlist, History (browser and integrated journey); ownership and signed-out refusal; loading, empty, error and abstention states; dark and light contrast and phone-width overflow (smoke); WCAG AA on login, Discover and shortlist (axe); synthetic-data notice on Discover; legacy assessment labels (Prompt 18 evidence). Open: TD-22 to TD-25 (accepted MVP limitations); TD-20 (AI assessment quality not revalidated). |
| 2026-12-03 | Source verification (read-only) | 4 unique external URLs checked by fetch, no corpus change. Wyscout definitions supported. OpenPlay accessible, release tag not shown, licence name not visible. FPL repo states no updates after 2024-25, contradicting the 2026-27 claim (TD-28). Watchlist empty-state test flake recorded (TD-27). Prior `pnpm verify` runs reused as evidence; none re-run. |
| 2026-12-03 | KB versioned chunk ids and TD-28 | Chunk ids include the KB version for new versions; legacy `-a` and `-12-01-a` ids unchanged. Collision guard refuses points owned by another version. `-b` ingested (110 points). Historical points: 125 of 125 unchanged (ids and payload hashes). Live eval Recall@5 = 1.000 over 24 queries. Live Qdrant tests 7/7. Integrity 0 problems. Citations 20 checked, 0 problems. `pnpm verify` exit 0 on rerun; first run had one TD-27 watchlist failure, passing in isolation. TD-28 resolved.
| 2026-12-03 | Prompt 23: integrity and Gate B | Reused 07–09B evidence; all 12 FPL manifest hashes and all ten final-audit input hashes match. B1/B2/B3/B4 and exact-position peer/methodology acceptance remain blocked; no real-data snapshot or scoring activation. See `docs/data/prompt-23-gate-b.md`. |
| 2026-12-03 | Prompt 23: verification | Final `pnpm verify` exit 0; 765/765 tests across ten packages, zero skips; pinned DuckDB spike `npm test` 7/7 on fictional CSV/Parquet. Independent review findings fixed and rechecked. No paid inference. |
| 2026-12-03 | Prompt 23: preservation | Hashes of 13 development core tables unchanged (4 snapshots, 12 runs, 10 assessments); four Qdrant collections retain their counts/configuration, main collection 235 points. Re-counted 2026-12-04: dev 4/12/10, four collections present. |
| 2026-12-04 | Prompt 23: independent review | Reviewed the uncommitted diff against the approved baseline (main `216cb74`). Re-ran the new ingestion, boundary and DuckDB spike tests: 21/21, 1/1 and 7/7 pass. Recomputed the three import manifests against local bytes (match). Dev counts unchanged (4 snapshots / 12 runs / 10 assessments). Opened TD-31 and TD-32 as non-blocking. Gate B and C remain blocked. Commit and PR requested by the owner for this review; no merge. |
| 2026-12-04 | Prompt 23H-G: closure | Real-data role gate (AP not validated; IF validated), nine-position family mapping with tests, DMF count reconciled to 57 (DMC 46 + DML 6 + DMR 5), PRD/TDD amendments, TD-36 to TD-38 recorded. db 99/99, engine 114/114, scouting-service 64/64 against wonderscout_test. |
| 2026-12-04 | Prompt 23I-D: discovery and activation evidence | Nine-position discovery (shared contract, engine `discoverCandidates`, service `runDiscovery`) with minutes presets 450/900/1350 and custom, default 900; optional tactical scoring unchanged; `data_snapshots.activation_evidence` (migration 0009) recorded by `activateSnapshot`; real-source capability guard fails closed. Tests: db 100/100, shared 20/20, engine 119/119, service 74/74; each package typechecks. TD-37 resolved; TD-36 partially addressed.
| 2026-12-04 | Prompt 23I-E: complete and activate (catalog, API, UI) | Discovery catalog section, `POST /api/scouting/discovery`, position-first panel; real-shaped end-to-end test (activation with `discovery` only; discovery yields `provider-data`; scoring refused with `real_data_blocked`; catalog gates AP and IF). Tests: db 100/100, shared 20/20, engine 119/119, scouting-service 78/78, api discovery route 3/3 (full api 107/107 before this route test was added), web 150/150; each package typechecks. TD-36 resolved for discovery; scoring gated. No real snapshot activated; no Gate B approval recorded. |
| 2026-12-04 | Prompt 25 closure: debt | Added TD-39 to TD-45 from the final live evaluation (Eval run `bc2a6544-da8d-43d0-bd9b-765f6c873174`). TD-16 and TD-20 gained evidence. No paid calls. |
