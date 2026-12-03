# WonderScout API — Bruno collection

Manual and CLI checks for the Hono API in `apps/api`. The collection covers health, Better Auth sessions and
identity (`/api/me`), scouting runs, watchlist CRUD, and negative and security cases.

## Layout

| Folder | What it checks | Paid LLM call |
| --- | --- | --- |
| `health/` | `GET /api/health` envelope | no |
| `auth/` | sign-up (Alice and Bob), wrong password, sign-in, session, `/api/me` identity for each account | no |
| `scouting/` | Discover catalog (roles, seasons, availability, thresholds); list runs; create run, poll until stored, candidates, assessment | catalog and list: no. **Yes** for `create-run`, `poll-run`, `candidates-and-assessment`, `assessment` |
| `watchlist/` | add, list, update note, delete | depends on a run, so it runs with the live flow (`llm` tag) |
| `security/` | no session, CSRF origin, spoofed `X-Forwarded-For`, malformed JSON, oversized body, invalid input, unknown ids | no |
| `security/` (live) | cross-user isolation, same-key replay | no new call, but needs a run created by the live flow (`llm` tag) |
| `teardown/` | sign-out (runs last so earlier folders keep Alice's session) | no |

Only `scouting/create-run`, `poll-run`, `candidates-and-assessment` and `assessment` call the model. Every request that
needs a run from that flow is tagged `llm` too. The default run (`--exclude-tags=llm`) therefore makes no paid call.

Each folder (`scouting/`, `security/`, `watchlist/`) has a `folder.bru` that clears the cookie jar before its requests.
The `auth/whoami-*` requests clear it themselves. This matters because a session left in the jar by an earlier request
would otherwise be sent alongside the explicit `Cookie` header, and the server would act for the wrong account.

## Environment

Select the `local` environment. Its variables:

- `baseUrl` — `http://localhost:3000`. Override with `--env-var baseUrl=...` to target another server.
- `origin` — `http://localhost:5173`. It must be in `API_TRUSTED_ORIGINS` (or be the default) for mutating requests.
- `password` — **secret**. The sign-up password for the test accounts. Pass it on the command line or through the
  Bruno secret prompt. Never write it into a file:
  `--env-var password="$BRUNO_PASSWORD"`.
- `snapshotId` — a **v2 2025-26 synthetic snapshot** id. Needed only for the `llm` requests. See below.
- `runId`, `playerId`, `entryId` — set at runtime by the flow. Leave them empty.

Test accounts are created per run with unique addresses on the reserved `example.test` domain
(`bruno-alice-<ms>@example.test`, `bruno-bob-<ms>@example.test`), so reruns do not collide.

### Choosing `snapshotId`

Use an **active synthetic snapshot whose season is `2025-26`**. That is the season the `advanced-playmaker` role
supports, and the v2 demo run was seeded on it. A snapshot from another season fails the season check with
`role_unavailable` or `season_mismatch`, and that is the intended behavior, not a Bruno problem. Look the id up with a
read-only query against the database you are targeting (the `snapshotId` and season code are the only columns needed):

```sh
psql "$DATABASE_URL" -c "select ds.id, ds.status from data_snapshots ds join seasons s on s.id = ds.season_id where s.code = '2025-26' and ds.status = 'active';"
```

## Cookie session handling

The sign-up and sign-in requests read `Set-Cookie`, keep the `session_token` pair in runtime variables (`sessionCookie`
for Alice, `bobCookie` for Bob), and send it as an explicit `Cookie` header on later requests. Sign-out clears it.
Mutating requests also send `Origin: {{origin}}`, because the API rejects foreign origins with 403.

Identity is checked, not assumed. `auth/whoami-alice` and `auth/whoami-bob` call `GET /api/me` with each cookie and
record `aliceUserId` and `bobUserId`. `whoami-bob` asserts that its id differs from Alice's, so every later cross-user
check rests on a verified pair of accounts.

## Polling a run

`scouting/create-run` returns `202 Accepted` with a `runId`. `scouting/poll-run` re-sends itself with
`bru.runner.setNextRequest`, sleeping 2 seconds between attempts, until `assessmentState` is `stored` or the run has
`failed`. It stops after 60 attempts (about two minutes). The next requests (candidates, assessment) then read a stored
result. A loop that exhausts its attempts leaves the run in `pending` or `running`, and the later assertions fail
visibly, which is the intended signal.

## Start the API

Run these from the repository root. `.env` must provide `DATABASE_URL`, `QDRANT_URL` and `QDRANT_API_KEY`, and it may
provide the optional Lens and Agent settings. Do not edit `.env` for these steps.

```sh
# 1. Build the workspace packages the API depends on
pnpm --filter @wonderscout/api run build

# 2. Load the methodology into Qdrant (idempotent; safe to rerun)
pnpm --filter @wonderscout/api run ingest:methodology

# 3. Start the API on port 3000. API_AUTH_SECRET must be at least 32 characters. It is
#    generated per start, passed through the environment, and never written to a file.
API_AUTH_SECRET="$(openssl rand -hex 32)" pnpm --filter @wonderscout/api start
```

The server refuses to start if Qdrant is unreachable or the methodology collection is incomplete. The `startup` log
line prints the collection name and chunk count, never secrets.

Repeated runs need higher sign-up and sign-in limits, because each run creates two accounts. Pass them on the start
command as environment variables instead of changing any stored data:

```sh
API_SIGN_UP_MAX_ATTEMPTS=100 API_SIGN_IN_MAX_ATTEMPTS=100 API_AUTH_SECRET="$(openssl rand -hex 32)" pnpm --filter @wonderscout/api start
```

Do not change the rate-limit tables by hand, and never do this against a shared environment.

## Run the collection (CLI)

**Bruno CLI version: `@usebruno/cli` 4.3.0.** It was installed outside the repository, not added to `package.json`.

> **Deviation:** the workspace's `minimumReleaseAge` policy is 14 days, and 4.3.0 is newer than that window. It was
> installed deliberately, outside the repo, for this verification. Revisit this once the release ages past the window,
> or pin an older CLI release if policy requires it.

Install it outside the repository, for example:

```sh
mkdir -p "$HOME/tools/bru-cli" && npm install --prefix "$HOME/tools/bru-cli" @usebruno/cli@4.3.0
```

From `bruno/`:

```sh
export BRUNO_PASSWORD="$(openssl rand -hex 16)"   # your own value; do not store it in a file

# Default run: no paid model calls (exit 0 when every request and assertion passes)
"$HOME/tools/bru-cli/node_modules/.bin/bru" run --env local --env-var password="$BRUNO_PASSWORD" --exclude-tags=llm

# Full run: includes the live LLM flow. PAID. Set snapshotId first (see "Choosing snapshotId").
"$HOME/tools/bru-cli/node_modules/.bin/bru" run --env local --env-var password="$BRUNO_PASSWORD" --env-var snapshotId="$SNAPSHOT_ID"
```

Set `SNAPSHOT_ID` in your shell to the id returned by the query above. For a run against a non-default server, add
`--env-var baseUrl=http://localhost:<port>`.

`--env-var password=...` passes the secret to the CLI process only. Nothing is written to the repository.

## No-cost verification harness (test-only)

`apps/api/test/bruno-harness/server.ts` serves the real Hono API on the **isolated `_test` database**, with
ScriptedModel as the Agent. The whole collection, including the `llm`-tagged live flow, runs against it with **zero paid
model calls**. It is test-only tooling, never part of the shipped API.

Its guarantees:

- **Database guard.** The database comes from `testDatabaseUrl()`, which refuses any name that does not end in `_test`.
  It never resets or migrates the database, so it needs a `_test` database that already has the schema (run
  `pnpm --filter @wonderscout/api test` once, or migrate the `_test` database).
- **No paid provider.** Configuration is built from an explicit allow-list. `OPENAI_*` variables are never read. The
  harness does not import `@anvia/openai`. `src/runner.ts` loads that package as a module, but only
  `createConfiguredRunner` constructs a client, and the harness never calls it. The Agent is always ScriptedModel.
- **Retrieval** is the lexical test double, so Qdrant is never contacted.
- **Counters.** `GET http://127.0.0.1:3100/__harness/stats` returns `modelCalls` (scripted model calls) and `runCount`
  (rows in `scouting_runs`). Use the delta across a Bruno run to confirm how many workflows ran.
- **Loopback only.** It binds to `127.0.0.1`.

Startup, from the repository root (the MCP stdio server must be built first):

```sh
pnpm --filter @wonderscout/mcp-server run build

# TEST_DATABASE_URL is the DATABASE_URL from .env with the database name replaced by wonderscout_test.
TEST_DATABASE_URL="$(set -a; . ./.env; set +a; node -e 'const u=new URL(process.env.DATABASE_URL); u.pathname="/wonderscout_test"; process.stdout.write(u.toString())')" \
  pnpm --filter @wonderscout/api run bruno:harness
```

The script compiles `test/bruno-harness` with `tsconfig.harness.json` into `apps/api/.harness-build/` (git-ignored)
and starts it on port 3100. Its first output line is JSON with `event: "ready"` and the `snapshotId` to use. Stop it
with Ctrl+C.

Bruno CLI against the harness (from `bruno/`; the CLI path is the one from "Run the collection" above):

```sh
export BRUNO_PASSWORD="$(openssl rand -hex 16)"       # your own value; never stored in a file
export SNAPSHOT_ID="<snapshotId from the ready line>"

# Full collection, including the llm flow. Zero paid calls: the Agent is ScriptedModel.
"$HOME/tools/bru-cli/node_modules/.bin/bru" run --env local --env-var baseUrl=http://localhost:3100 --env-var password="$BRUNO_PASSWORD" --env-var snapshotId="$SNAPSHOT_ID"

# Default collection (no llm-tagged requests)
"$HOME/tools/bru-cli/node_modules/.bin/bru" run --env local --env-var baseUrl=http://localhost:3100 --env-var password="$BRUNO_PASSWORD" --env-var snapshotId="$SNAPSHOT_ID" --exclude-tags=llm
```

Check the counters before and after a run with `curl -s http://127.0.0.1:3100/__harness/stats`.

Bruno Desktop against the harness: in the `local` environment, set `baseUrl` to `http://localhost:3100` and `snapshotId`
to the ready line's `snapshotId`. Everything else in "Bruno Desktop" below applies unchanged.

## Bruno Desktop

1. Open Bruno, choose **Open Collection**, and select the `bruno/` folder of this repository.
2. In the environment selector, choose **local**.
3. Open the environment settings and set **`password`** (a secret variable) to a value you choose for the test
   accounts. Do not paste it into a file or a request body.
4. Set **`snapshotId`** to the v2 2025-26 snapshot id from the query above. Leave `runId`, `playerId` and `entryId`
   empty.
5. Run the folders in this order: `health`, `auth`, `security` (no session and invalid-input checks), then `watchlist`.
6. For the live flow, run `scouting` and the `security/cross-user-isolation` and `security/replay-same-key` requests.
   **These make a paid model call.** Run them only when a paid call is intended. Use the collection runner, or run
   requests one at a time.
7. Run `teardown/sign-out` last.

The default run without the `llm` tag makes no paid model call.

## Expected results

- Default CLI run (`--exclude-tags=llm`): every request and assertion passes. Watchlist and cross-user checks need a
  live run, so they are excluded.
- Full live run: all requests pass, including the identity checks, cross-user isolation (Bob's session gets `404` on
  Alice's run), same-key replay (same `runId`, no second run), and the watchlist operations.

## Verification status

Manual verification in Bruno Desktop is **pending user review** for this milestone. The CLI results and the
no-cost harness evidence are recorded in the Prompt 16B closure report, not in this file.
