import { findRunByIdempotencyKey, findSeasonByCode, type Db, type ScoutingRun } from '@wonderscout/db';
import { randomUUID } from 'node:crypto';
import {
  ROLE_REGISTRY,
  canonicalJson,
  evaluateScouting,
  toScoutingEngineResponse,
  type EngineDataPort,
  type PlayerRecord,
  type RoleDefinition,
  type ScoutingQuery,
  type ScoutingRunOutput,
  type SeasonCode,
} from '@wonderscout/scouting-engine';
import { isSeasonCode } from './constants.js';
import { requirePrincipal, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';
import { loadSnapshotInputs } from './loader.js';
import { mapSnapshotToPlayerRecords, type MappedSnapshot } from './mapping.js';
import { persistRun, type PersistedRun, type StoredRunResult } from './persist.js';
import { loadValidatedSnapshot } from './read-model.js';

/**
 * What to score. The acting user is NOT here: it comes from the trusted `ScoutingContext`, so a request body can
 * never choose whose runs these are.
 */
export interface ScoutingRequest {
  snapshotId: string;
  /** Must equal the season of the snapshot. Checked, never inferred. */
  season: string;
  roleId: string;
  /** ISO date (YYYY-MM-DD). Supplied by the caller; the service never reads the clock. */
  evaluationDate: string;
  ageMin: number;
  ageMax: number;
  minMinutes?: number;
  limit: 3 | 4 | 5;
  /** The user's scouting brief. Stored in `filters` so the run keeps the criteria it was created with. */
  brief?: string;
  idempotencyKey?: string;
  traceId?: string;
}

/** Engine lease length. Long enough for the deterministic engine to finish; short enough that a crash is recovered soon. */
export const ENGINE_LEASE_MS = 60_000;

export interface ScoutingOptions {
  /** Role registry to evaluate against. Defaults to the engine's registry. Tests inject variants here. */
  roles?: readonly RoleDefinition[];
  /** Lease length for the engine phase. Tests shorten it to exercise expiry. */
  leaseMs?: number;
  /** Lease owner for this call. Defaults to a fresh uuid per call, so concurrent requests never share an owner. */
  leaseOwner?: string;
}

/**
 * Runs the deterministic engine over one validated synthetic snapshot and persists the run.
 *
 * Order matters. Every boundary check and the full engine evaluation happen in memory before any row is written,
 * so a rejected snapshot, real-data input or engine input error leaves no run behind. The idempotency key is
 * claimed by an insert guarded by a unique index, so concurrent identical requests produce one run.
 */
export async function runScouting(
  db: Db,
  ctx: ScoutingContext,
  request: ScoutingRequest,
  options: ScoutingOptions = {},
): Promise<PersistedRun> {
  validateRequest(request);
  await requirePrincipal(db, ctx);
  const roles = options.roles ?? ROLE_REGISTRY;

  const { snapshot } = await loadValidatedSnapshot(db, request.snapshotId);

  const season = await findSeasonByCode(db, request.season);
  if (!season || season.id !== snapshot.seasonId) {
    throw new ScoutingServiceError(
      'season_mismatch',
      `request season ${request.season} does not match the season of snapshot ${snapshot.id}`,
    );
  }

  const filters = buildFilters(request);
  if (request.idempotencyKey !== undefined) {
    const existing = await findRunByIdempotencyKey(db, {
      userId: ctx.userId,
      idempotencyKey: request.idempotencyKey,
    });
    if (existing) {
      // The same-request check runs before any takeover: a different request never reuses someone else's key.
      assertSameRequest(existing, request, snapshot.id, snapshot.seasonId, filters);
      if (existing.runStatus !== 'created') return replayStored(existing);
    }
  }

  const seasonCode = request.season;
  if (!isSeasonCode(seasonCode)) {
    throw new ScoutingServiceError('request_invalid', `season ${seasonCode} is not supported`);
  }
  const query: ScoutingQuery = buildQuery(request, seasonCode);

  const inputs = await loadSnapshotInputs(db, snapshot, seasonCode);
  const mapped = mapSnapshotToPlayerRecords(inputs);
  const port = createSnapshotDataPort(mapped);
  const players = await port.loadPlayerRecords({ snapshotId: snapshot.id, season: seasonCode });

  const run = evaluateScouting(players, query, roles);

  const kbVersion = roles
    .map((role) => `${role.id}@${role.version}`)
    .sort()
    .join(';');

  const result: StoredRunResult = {
    ...toScoutingEngineResponse(snapshot.id, run),
    kbVersion,
    metricDefinitions: mapped.metricDefinitions,
  };

  const outcome = await persistRun(db, {
    leaseOwner: options.leaseOwner ?? randomUUID(),
    leaseMs: options.leaseMs ?? ENGINE_LEASE_MS,
    userId: ctx.userId,
    snapshotId: snapshot.id,
    seasonId: snapshot.seasonId,
    query,
    filters,
    kbVersion,
    traceId: request.traceId ?? null,
    idempotencyKey: request.idempotencyKey ?? null,
    run,
    mapped,
    result,
  });
  if (outcome.kind === 'created') return outcome.persisted;

  // Lost the claim to a concurrent request: judge the existing run exactly as a sequential replay would.
  assertSameRequest(outcome.run, request, snapshot.id, snapshot.seasonId, filters);
  return replayStored(outcome.run);
}

/** Adapter that exposes mapped records through the engine's data port. */
export function createSnapshotDataPort(mapped: MappedSnapshot): EngineDataPort {
  return {
    async loadPlayerRecords(): Promise<readonly PlayerRecord[]> {
      return mapped.players;
    },
  };
}

function buildQuery(request: ScoutingRequest, season: SeasonCode): ScoutingQuery {
  const query: ScoutingQuery = {
    season,
    roleId: request.roleId,
    evaluationDate: request.evaluationDate,
    ageMin: request.ageMin,
    ageMax: request.ageMax,
    limit: request.limit,
  };
  if (request.minMinutes !== undefined) query.minMinutes = request.minMinutes;
  return query;
}

function buildFilters(request: ScoutingRequest): Record<string, unknown> {
  const filters: Record<string, unknown> = {
    ageMin: request.ageMin,
    ageMax: request.ageMax,
    minMinutes: request.minMinutes ?? null,
    limit: request.limit,
  };
  // The brief is stored only when supplied, so runs created without one keep exactly their previous stored shape.
  if (request.brief !== undefined) filters['brief'] = request.brief;
  return filters;
}

function validateRequest(request: ScoutingRequest): void {
  if (request.idempotencyKey !== undefined && request.idempotencyKey.trim() === '') {
    throw new ScoutingServiceError('request_invalid', 'idempotencyKey must not be empty when supplied');
  }
  if (!isSeasonCode(request.season)) {
    throw new ScoutingServiceError('request_invalid', `season ${request.season} is not supported`);
  }
}

/** Same key with a different request is a conflict. Checked before anything is taken over or replayed. */
function assertSameRequest(
  existing: ScoutingRun,
  request: ScoutingRequest,
  snapshotId: string,
  seasonId: string,
  filters: Record<string, unknown>,
): void {
  const sameRequest =
    existing.snapshotId === snapshotId &&
    existing.seasonId === seasonId &&
    existing.roleId === request.roleId &&
    existing.evaluationDate === request.evaluationDate &&
    canonicalJson(existing.filters) === canonicalJson(filters);
  if (!sameRequest) {
    throw new ScoutingServiceError('idempotency_conflict', 'idempotency key was used before for a different request');
  }
}

/**
 * Same key and same request returns the stored run. A run still held by a live engine lease is reported as in
 * progress, so the caller retries rather than guessing. A run that failed is never reused; its key is not burned,
 * because a retry takes over the lease, but a failed run (only possible from older rows) needs a new key.
 */
function replayStored(existing: ScoutingRun): PersistedRun {
  if (existing.runStatus === 'created' || existing.runStatus === 'running') {
    throw new ScoutingServiceError('idempotency_in_progress', 'a run with this idempotency key is still being written; retry');
  }
  if (existing.runStatus !== 'completed' || existing.scoutingOutcome === null) {
    throw new ScoutingServiceError(
      'idempotency_conflict',
      `an earlier run with this idempotency key did not complete (status ${existing.runStatus}); use a new key`,
    );
  }
  return {
    runId: existing.id,
    created: false,
    outcome: existing.scoutingOutcome,
    candidateCount: existingCandidateCount(existing),
    result: existing.result as StoredRunResult,
  };
}

function existingCandidateCount(existing: ScoutingRun): number {
  const result = existing.result as { run?: ScoutingRunOutput } | null;
  return result?.run?.candidates.length ?? 0;
}
