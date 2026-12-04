# Tavily Deep Scout (optional, on-demand)

Status: MVP. The live Tavily contract was checked with one neutral, non-player basic search (1 credit). Gate B remains blocked for real player data; no real player has been sent to Tavily.

## What it does

For one candidate in the Player Dossier, the owner can click **Research on the web**. The server runs exactly three
Tavily **search** calls built from the run data (name, team, season), filters the results, and asks a tool-less Agent to
write short observations that cite the sources. The result is shown in a separate panel labelled as web-sourced AI text.

It never changes the stored assessment, the tactical fit score, the ranking, the statistical evidence or the deterministic
engine metrics.

Out of scope: Tavily Extract, Crawl and Research APIs; automatic runs; more than one player per request.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEEP_SCOUT_ENABLED` | unset (off) | `true` enables the endpoint. Unset or `false` makes it answer 503 `deep_scout_disabled`. |
| `TAVILY_API_KEY` | none | Required when enabled. Never logged or printed. |
| `TAVILY_MCP_URL` | `https://mcp.tavily.com/mcp/` | Optional override. Must be `https` with no credentials; otherwise startup fails. |
| `DEEP_SCOUT_TIMEOUT_MS` | `30000` | Per-request timeout covering the searches and the Agent step. |
| `DEEP_SCOUT_DAILY_CREDIT_LIMIT` | `100` | Searches allowed per UTC day, per process. Exhausted requests are refused before any search. |

Any other value for these variables fails startup. The OpenAI settings used by the other Agents are reused.

## Endpoint

`POST /api/scouting/runs/:runId/players/:playerId/deep-scout` (session and CSRF protected, no body).

Response: a `DeepScoutResult` (`packages/shared/src/deep-scout.ts`) with `status`, `refusalReason`, `observations`,
`sources` (`S1..S8`, https only), `limitations`, `searchCalls` and `generatedAt`.

## Architecture

- `packages/scouting-workflow/src/deep-scout/`: `gates.ts` (eligibility), `queries.ts` (fixed three-query plan),
  `search.ts` (Tavily MCP `tavily_search` client; arguments `query`, `search_depth: basic`, `max_results: 5`, `include_raw_content: false`), `budget.ts` (credit guard),
  `untrusted.ts` (sanitising, instruction filter, URL checks), `identity.ts` (name and team match),
  `validate.ts` (citation and number grounding), `agent.ts` (tool-less Agent, `maxTurns: 2`, `temperature: 0`),
  `service.ts` (orchestration, timeout, Lens trace with counts and status only), `connector.ts` (Streamable HTTP MCP).
- `apps/api`: `runner.ts` (`createConfiguredDeepScout`), `app.ts` (route), `config.ts` (settings).
- `apps/web`: `features/dossier/DeepScoutPanel.tsx`, `requestDeepScout` in `scouting-api.ts`.

Search results are untrusted. Source text is delimited and escaped before it reaches the model, instruction-like text is
withheld, and observations are rejected unless they cite a real source and contain no URL and no number absent from
their sources.

## Gates and refusals

- Synthetic players are refused in production (`synthetic_player`) before any connection or search. The test-only flag
  `allowSyntheticForVerification` is used only by tests.
- Real players are refused while `GATE_B_APPROVED = false` (`gate_b_blocked`).
- A connection failure returns `unavailable` without spending credits.

## Limits and known gaps

- **Credit guard is in-memory and per process** (TD-33). A restart or a second instance resets or multiplies the daily
  limit. Tavily billing is the only hard cap until a shared counter exists.
- **Live contract verified on one search only** (TD-35). Endpoint `https://mcp.tavily.com/mcp/`, `Authorization: Bearer`
  and tool `tavily_search` were confirmed by `tools/list` and one search. The server rejects `include_answer`, which is
  no longer sent. Argument names beyond that are confirmed only by server acceptance, and `published_date` is unconfirmed.
- **Identity and claim checks are heuristics** (TD-34). Identity needs the full name and, when known, the team in the
  same sentence. Numbers must match a cited source as whole tokens. Common names and paraphrases can still pass.
- Live calls and paid inference need explicit owner approval.

## Verification

- `packages/scouting-workflow`: `npx vitest run deep-scout`, 49 tests, including evals for citation grounding, identity
  mismatch, unsupported claims, prompt injection, tool failure, and the Tavily tool contract.
- `apps/api`: `test/config-runner.test.ts` covers the deep-scout settings, including the `TAVILY_MCP_URL` rules.
- `apps/web`: `src/features/dossier/DeepScoutPanel.test.tsx`, 6 tests (no request on render, POST once, cited output,
  refusal wording, disabled state, fixed error text, rejection of a non-https source).
- `apps/api`: `test/deep-scout.test.ts`, 8 tests (401, 503, CSRF, synthetic refusal with zero searches, mocked
  end-to-end with the dossier, ranking and stored assessment checked unchanged, cross-principal access).
- Typecheck: workflow, API and web pass.
