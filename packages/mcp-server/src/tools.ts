import { z } from 'zod';
import { findSeasonById, listPlayersByIds, type Db } from '@wonderscout/db';
import type { PlayerRecord, RoleDefinition } from '@wonderscout/scouting-engine';
import {
  listSyntheticActiveSnapshots,
  requirePrincipal,
  type LoadedSnapshot,
  type ScoutingContext,
} from '@wonderscout/scouting-service';
import { ToolError, toToolError } from './errors.js';
import type { SnapshotReadCache } from './read-cache.js';

/**
 * The five read-only tools. Nothing here calls the scoring service's `runScouting`, writes a row, or runs the
 * engine: the tools only read validated synthetic snapshots and shape what is already stored.
 *
 * Identity never comes from tool arguments. `ctx` is the trusted principal the launcher provided, and each call
 * re-checks it. Input schemas are strict, so an argument such as `userId` is rejected rather than ignored.
 */

export interface ToolDeps {
  readonly db: Db;
  readonly ctx: ScoutingContext;
  readonly cache: SnapshotReadCache;
  /** Role registry the role filter is checked against. Defaults to the engine registry in the server. */
  readonly roles: readonly RoleDefinition[];
}

// ---------------------------------------------------------------------------------------------------------------
// Input schemas (strict: unknown keys are rejected, so no identity or extra field can ride along)
// ---------------------------------------------------------------------------------------------------------------

const SnapshotIdField = z
  .uuid()
  .describe('Synthetic snapshot id. Omit to use the newest active synthetic snapshot.');
const PlayerIdField = z.uuid().describe('Player id as returned by search_players.');
const MetricKeyField = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/, 'metric keys are lowercase snake_case')
  .describe('Metric key, for example key_passes.');

function noDuplicates<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}

export const SearchPlayersInput = z.strictObject({
  snapshotId: SnapshotIdField.optional(),
  roleId: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Only players whose position fits this role. Without a snapshotId, the newest snapshot of a season the role supports is used.'),
  query: z.string().trim().min(1).max(80).optional().describe('Case-insensitive match on the display name.'),
  minMinutes: z.int().min(0).max(10000).optional(),
  limit: z.int().min(1).max(50).default(20),
});

export const GetPlayerProfileInput = z.strictObject({
  snapshotId: SnapshotIdField.optional(),
  playerId: PlayerIdField,
});

export const GetPlayerStatsInput = z.strictObject({
  snapshotId: SnapshotIdField.optional(),
  playerId: PlayerIdField,
  metricKeys: z
    .array(MetricKeyField)
    .min(1)
    .max(20)
    .refine(noDuplicates, 'metricKeys must not repeat')
    .optional()
    .describe('Metrics to return. Omit to return every metric recorded for the player.'),
});

export const ComparePlayersInput = z.strictObject({
  snapshotId: SnapshotIdField.optional(),
  playerIds: z
    .array(PlayerIdField)
    .min(2)
    .max(5)
    .refine(noDuplicates, 'playerIds must not repeat'),
  metricKeys: z
    .array(MetricKeyField)
    .min(1)
    .max(10)
    .refine(noDuplicates, 'metricKeys must not repeat'),
});

export const GetDataCoverageInput = z.strictObject({
  snapshotId: SnapshotIdField.optional(),
});

export type SearchPlayersArgs = z.infer<typeof SearchPlayersInput>;
export type GetPlayerProfileArgs = z.infer<typeof GetPlayerProfileInput>;
export type GetPlayerStatsArgs = z.infer<typeof GetPlayerStatsInput>;
export type ComparePlayersArgs = z.infer<typeof ComparePlayersInput>;
export type GetDataCoverageArgs = z.infer<typeof GetDataCoverageInput>;

// ---------------------------------------------------------------------------------------------------------------
// Output schemas (advertised to the client; the handlers below build values that match them)
// ---------------------------------------------------------------------------------------------------------------

const EvidenceOutput = z.object({
  minutesSourceRecordId: z.uuid(),
  positionSourceRecordId: z.uuid(),
  dobEvidenceRef: z.string().nullable(),
});

/** Provider season total: every contributing match row, so the citation is complete and traceable (25B). */
const AggregateOutput = z.object({
  sourceRecordIds: z.array(z.uuid()),
  matchRowCount: z.number().int().nonnegative(),
  aggregationPolicy: z.string().nullable(),
});

const MetricReadingOutput = z.object({
  key: z.string(),
  observed: z.boolean(),
  value: z.number().nullable(),
  nullReason: z.string().nullable(),
  sourceRecordId: z.uuid().nullable(),
  aggregate: AggregateOutput.optional(),
});

const MetricDefinitionOutput = z.object({
  key: z.string(),
  unit: z.string().nullable(),
  formula: z.string().nullable(),
  calculationVersion: z.string().nullable(),
  metricVersion: z.number().int().nullable(),
});

const SnapshotOutput = z.object({
  snapshotId: z.uuid(),
  seasonCode: z.string(),
});

export const SearchPlayersOutput = SnapshotOutput.extend({
  roleId: z.string().nullable(),
  totalMatched: z.int(),
  players: z.array(
    z.object({
      playerId: z.uuid(),
      displayName: z.string(),
      position: z.string(),
      minutes: z.number().nullable(),
      dobStatus: z.string(),
      evidence: EvidenceOutput,
    }),
  ),
});

export const GetPlayerProfileOutput = SnapshotOutput.extend({
  player: z.object({
    playerId: z.uuid(),
    displayName: z.string(),
    position: z.string(),
    minutes: z.object({ value: z.number().nullable(), sourceRecordId: z.uuid(), aggregate: AggregateOutput.optional() }),
    dob: z.object({
      status: z.string(),
      isoDate: z.string().nullable(),
      sourceRecordId: z.uuid().nullable(),
    }),
  }),
  evidence: EvidenceOutput,
  metricKeys: z.array(z.string()),
});

export const GetPlayerStatsOutput = SnapshotOutput.extend({
  playerId: z.uuid(),
  metrics: z.array(MetricReadingOutput.extend(MetricDefinitionOutput.omit({ key: true }).shape)),
});

export const ComparePlayersOutput = SnapshotOutput.extend({
  metrics: z.array(MetricDefinitionOutput),
  players: z.array(
    z.object({
      playerId: z.uuid(),
      displayName: z.string(),
      position: z.string(),
      values: z.array(MetricReadingOutput),
    }),
  ),
});

export const GetDataCoverageOutput = SnapshotOutput.extend({
  snapshot: z.object({
    status: z.string(),
    dataAsOf: z.string(),
    activatedAt: z.string().nullable(),
  }),
  source: z.object({
    name: z.string(),
    rightsStatus: z.string(),
    synthetic: z.literal(true),
  }),
  counts: z.object({
    players: z.int(),
    sourceRecords: z.int(),
    positionRecords: z.int(),
    observations: z.int(),
  }),
  metrics: z.array(
    z.object({
      key: z.string(),
      unit: z.string(),
      observedForPlayers: z.int(),
      notObservedForPlayers: z.int(),
      coverageRatio: z.number(),
    }),
  ),
});

// ---------------------------------------------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------------------------------------------

/** Re-checks the trusted principal on every call. A removed or forged principal fails here, not at startup only. */
async function ensurePrincipal(deps: ToolDeps): Promise<void> {
  await requirePrincipal(deps.db, deps.ctx);
}

/**
 * Snapshot resolution (TDD §4.2 step 2, PRD season rules).
 *
 * - An explicit `snapshotId` is loaded and validated strictly. If a `roleId` is also given, the role must support
 *   that snapshot's season, otherwise the call is refused. Nothing is switched silently.
 * - Without a `snapshotId`, the candidates are the active synthetic snapshots, newest activation first. When a
 *   `roleId` is given, only snapshots whose season the role supports are candidates. The first candidate is loaded
 *   with the same strict validation as an explicit id. An invalid candidate is an error, not a reason to fall back
 *   to an older snapshot, so a season or validity problem is never hidden.
 * - Without a `roleId`, the newest active synthetic snapshot is used, as before.
 */
async function resolveSnapshot(deps: ToolDeps, snapshotId: string | undefined, roleId?: string): Promise<LoadedSnapshot> {
  if (snapshotId !== undefined) {
    const loaded = await deps.cache.load(snapshotId);
    if (roleId !== undefined) resolveRole(deps.roles, roleId, loaded.seasonCode);
    return loaded;
  }

  const role = roleId === undefined ? undefined : resolveRoleDefinition(deps.roles, roleId);
  const active = await listSyntheticActiveSnapshots(deps.db);
  for (const candidate of active) {
    if (role === undefined) return deps.cache.load(candidate.id);
    const season = await findSeasonById(deps.db, candidate.seasonId);
    if (season && (role.supportedSeasons as readonly string[]).includes(season.code)) {
      return deps.cache.load(candidate.id);
    }
  }
  if (role !== undefined) {
    throw new ToolError('role_unavailable', `no active synthetic snapshot supports role ${role.id}`);
  }
  throw new ToolError('no_active_snapshot', 'no active synthetic snapshot is available');
}

function findPlayer(loaded: LoadedSnapshot, playerId: string): PlayerRecord {
  const player = loaded.mapped.players.find((p) => p.playerId === playerId);
  if (!player) throw new ToolError('player_not_found', `player ${playerId} is not in snapshot ${loaded.snapshot.id}`);
  return player;
}

function evidenceOf(loaded: LoadedSnapshot, playerId: string) {
  const provenance = loaded.mapped.provenanceByPlayer.get(playerId);
  if (!provenance) {
    throw new ToolError('snapshot_inconsistent', `player ${playerId} has no provenance in snapshot ${loaded.snapshot.id}`);
  }
  return {
    minutesSourceRecordId: provenance.minutesSourceRecordId,
    positionSourceRecordId: provenance.positionSourceRecordId,
    dobEvidenceRef: provenance.dobEvidenceRef,
  };
}

/** Display names come from the identity repository. The engine never sees them. */
async function displayNames(db: Db, playerIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (playerIds.length === 0) return names;
  for (const row of await listPlayersByIds(db, playerIds)) names.set(row.id, row.displayName);
  return names;
}

function resolveRoleDefinition(roles: readonly RoleDefinition[], roleId: string): RoleDefinition {
  const role = roles.find((r) => r.id === roleId);
  if (!role || role.status === 'disabled') {
    throw new ToolError('role_unavailable', `role ${roleId} is not available for scouting`);
  }
  return role;
}

function resolveRole(roles: readonly RoleDefinition[], roleId: string, seasonCode: string): RoleDefinition {
  const role = resolveRoleDefinition(roles, roleId);
  if (!(role.supportedSeasons as readonly string[]).includes(seasonCode)) {
    throw new ToolError('role_unavailable', `role ${roleId} does not support season ${seasonCode}`);
  }
  return role;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One metric value for one player. A missing or null value is reported as not observed and is never shown as zero.
 * Keys the snapshot does not define at all are reported as such, so the caller cannot mistake them for data.
 */
/** Key under which the snapshot's minutes observation is defined (see scouting-service mapping). */
const MINUTES_KEY = 'minutes';

function readMetric(loaded: LoadedSnapshot, player: PlayerRecord, key: string) {
  const definition = loaded.mapped.metricDefinitions.find((d) => d.metricKey === key);
  const metric = player.metrics[key];
  if (!definition) {
    return {
      definition: null,
      reading: { key, observed: false, value: null, nullReason: 'metric_not_in_snapshot', sourceRecordId: null },
    };
  }
  const definitionOut = {
    key,
    unit: definition.unit,
    formula: definition.formula,
    calculationVersion: definition.calculationVersion,
    metricVersion: definition.metricVersion,
  };
  // Minutes are a first-class field of the player record (the mapping keeps them out of `metrics`), so read them
  // from there, with the same source record that search_players reports.
  if (key === MINUTES_KEY) {
    const observed = player.minutes.value !== null;
    return {
      definition: definitionOut,
      reading: {
        key,
        observed,
        value: player.minutes.value,
        nullReason: observed ? null : 'not_recorded',
        sourceRecordId: player.minutes.sourceRecordId,
        ...(player.minutes.aggregate === undefined ? {} : { aggregate: player.minutes.aggregate }),
      },
    };
  }
  if (!metric) {
    return {
      definition: definitionOut,
      reading: { key, observed: false, value: null, nullReason: 'not_observed_for_player', sourceRecordId: null },
    };
  }
  const observed = metric.value !== null;
  return {
    definition: definitionOut,
    reading: {
      key,
      observed,
      value: metric.value,
      nullReason: observed ? null : (metric.nullReason ?? 'not_recorded'),
      sourceRecordId: metric.sourceRecordId,
      ...(metric.aggregate === undefined ? {} : { aggregate: metric.aggregate }),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Tool handlers
// ---------------------------------------------------------------------------------------------------------------

export async function searchPlayers(deps: ToolDeps, args: SearchPlayersArgs) {
  await ensurePrincipal(deps);
  const loaded = await resolveSnapshot(deps, args.snapshotId, args.roleId);
  const role = args.roleId === undefined ? undefined : resolveRole(deps.roles, args.roleId, loaded.seasonCode);
  const names = await displayNames(deps.db, loaded.mapped.players.map((p) => p.playerId));

  const query = args.query?.toLowerCase();
  const matched = loaded.mapped.players
    .filter((p) => role === undefined || role.allowedPositions.includes(p.position))
    .filter((p) => args.minMinutes === undefined || (p.minutes.value ?? -1) >= args.minMinutes)
    .filter((p) => query === undefined || (names.get(p.playerId) ?? '').toLowerCase().includes(query))
    .sort((a, b) => compareIds(a.playerId, b.playerId));

  return {
    snapshotId: loaded.snapshot.id,
    seasonCode: loaded.seasonCode,
    roleId: role?.id ?? null,
    totalMatched: matched.length,
    players: matched.slice(0, args.limit).map((p) => ({
      playerId: p.playerId,
      displayName: names.get(p.playerId) ?? '',
      position: p.position,
      minutes: p.minutes.value,
      dobStatus: p.dob.status,
      evidence: evidenceOf(loaded, p.playerId),
    })),
  };
}

export async function getPlayerProfile(deps: ToolDeps, args: GetPlayerProfileArgs) {
  await ensurePrincipal(deps);
  const loaded = await resolveSnapshot(deps, args.snapshotId);
  const player = findPlayer(loaded, args.playerId);
  const names = await displayNames(deps.db, [player.playerId]);

  return {
    snapshotId: loaded.snapshot.id,
    seasonCode: loaded.seasonCode,
    player: {
      playerId: player.playerId,
      displayName: names.get(player.playerId) ?? '',
      position: player.position,
      minutes: {
        value: player.minutes.value,
        sourceRecordId: player.minutes.sourceRecordId,
        ...(player.minutes.aggregate === undefined ? {} : { aggregate: player.minutes.aggregate }),
      },
      // A date is shown only when it is verified. Unverified source values never leave as dates.
      dob: {
        status: player.dob.status,
        isoDate: player.dob.status === 'verified' ? player.dob.isoDate : null,
        sourceRecordId: player.dob.sourceRecordId,
      },
    },
    evidence: evidenceOf(loaded, player.playerId),
    metricKeys: Object.keys(player.metrics).sort(),
  };
}

export async function getPlayerStats(deps: ToolDeps, args: GetPlayerStatsArgs) {
  await ensurePrincipal(deps);
  const loaded = await resolveSnapshot(deps, args.snapshotId);
  const player = findPlayer(loaded, args.playerId);
  const keys = args.metricKeys ?? Object.keys(player.metrics).sort();

  return {
    snapshotId: loaded.snapshot.id,
    seasonCode: loaded.seasonCode,
    playerId: player.playerId,
    metrics: keys.map((key) => {
      const { definition, reading } = readMetric(loaded, player, key);
      return { ...reading, unit: definition?.unit ?? null, formula: definition?.formula ?? null, calculationVersion: definition?.calculationVersion ?? null, metricVersion: definition?.metricVersion ?? null };
    }),
  };
}

export async function comparePlayers(deps: ToolDeps, args: ComparePlayersArgs) {
  await ensurePrincipal(deps);
  const loaded = await resolveSnapshot(deps, args.snapshotId);
  // Players come back in the order requested, so the caller's ordering is kept and never re-ranked here.
  const players = args.playerIds.map((id) => findPlayer(loaded, id));
  const names = await displayNames(deps.db, args.playerIds);

  const definitions = new Map<string, ReturnType<typeof readMetric>['definition']>();
  const rows = players.map((player) => ({
    playerId: player.playerId,
    displayName: names.get(player.playerId) ?? '',
    position: player.position,
    values: args.metricKeys.map((key) => {
      const { definition, reading } = readMetric(loaded, player, key);
      if (definition) definitions.set(key, definition);
      return reading;
    }),
  }));

  return {
    snapshotId: loaded.snapshot.id,
    seasonCode: loaded.seasonCode,
    metrics: args.metricKeys.map((key) => definitions.get(key) ?? { key, unit: null, formula: null, calculationVersion: null, metricVersion: null }),
    players: rows,
  };
}

export async function getDataCoverage(deps: ToolDeps, args: GetDataCoverageArgs) {
  await ensurePrincipal(deps);
  const loaded = await resolveSnapshot(deps, args.snapshotId);
  const observations = loaded.inputs.observations;

  const byKey = new Map<string, { unit: string; observed: number; notObserved: number }>();
  for (const observation of observations) {
    const entry = byKey.get(observation.metricKey) ?? { unit: observation.unit, observed: 0, notObserved: 0 };
    if (observation.value === null) entry.notObserved += 1;
    else entry.observed += 1;
    byKey.set(observation.metricKey, entry);
  }

  return {
    snapshotId: loaded.snapshot.id,
    seasonCode: loaded.seasonCode,
    snapshot: {
      status: loaded.snapshot.status,
      dataAsOf: loaded.snapshot.dataAsOf,
      activatedAt: loaded.snapshot.activatedAt?.toISOString() ?? null,
    },
    source: { name: loaded.source.name, rightsStatus: loaded.source.rightsStatus, synthetic: true as const },
    counts: {
      players: loaded.inputs.statRows.length,
      sourceRecords: loaded.inputs.snapshotSourceRecordIds.length,
      positionRecords: loaded.inputs.positionRecords.length,
      observations: observations.length,
    },
    metrics: [...byKey.entries()]
      .sort(([a], [b]) => compareIds(a, b))
      .map(([key, entry]) => {
        const total = entry.observed + entry.notObserved;
        return {
          key,
          unit: entry.unit,
          observedForPlayers: entry.observed,
          notObservedForPlayers: entry.notObserved,
          coverageRatio: total === 0 ? 0 : Math.round((entry.observed / total) * 10000) / 10000,
        };
      }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Catalog and dispatch
// ---------------------------------------------------------------------------------------------------------------

export const TOOL_NAMES = [
  'search_players',
  'get_player_profile',
  'get_player_stats',
  'compare_players',
  'get_data_coverage',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export const TOOL_CATALOG = {
  search_players: {
    title: 'Search synthetic players',
    description:
      'Lists players in a validated synthetic snapshot, optionally filtered by role fit, name and minimum minutes. Read-only; returns evidence source-record ids. Synthetic data only.',
    input: SearchPlayersInput,
    output: SearchPlayersOutput,
    annotations: READ_ONLY,
  },
  get_player_profile: {
    title: 'Get synthetic player profile',
    description:
      'Returns one player’s position, minutes, date-of-birth status and evidence references. A date is returned only when verified. Read-only.',
    input: GetPlayerProfileInput,
    output: GetPlayerProfileOutput,
    annotations: READ_ONLY,
  },
  get_player_stats: {
    title: 'Get synthetic player statistics',
    description:
      'Returns a player’s metric values with units, formulas, source-record ids and null reasons. Unobserved metrics are null, never zero. Read-only.',
    input: GetPlayerStatsInput,
    output: GetPlayerStatsOutput,
    annotations: READ_ONLY,
  },
  compare_players: {
    title: 'Compare synthetic players',
    description:
      'Side-by-side metric values for 2 to 5 players in the requested order, with evidence per value. Does not rank or score. Read-only.',
    input: ComparePlayersInput,
    output: ComparePlayersOutput,
    annotations: READ_ONLY,
  },
  get_data_coverage: {
    title: 'Get synthetic data coverage',
    description:
      'Reports the snapshot’s status, source, row counts and per-metric observation coverage, so the caller knows how much data backs an answer. Read-only.',
    input: GetDataCoverageInput,
    output: GetDataCoverageOutput,
    annotations: READ_ONLY,
  },
} as const;

function parseInput<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ');
    throw new ToolError('invalid_input', `invalid arguments: ${details}`);
  }
  return result.data as z.infer<T>;
}

/**
 * Validates the arguments against the tool's strict schema, then runs the tool. Every failure leaves here as a
 * ToolError with a stable code, so the server and the tests see the same mapping.
 */
export async function callTool(deps: ToolDeps, name: ToolName, rawArgs: unknown): Promise<unknown> {
  try {
    return await dispatch(deps, name, rawArgs);
  } catch (error) {
    throw toToolError(error);
  }
}

async function dispatch(deps: ToolDeps, name: ToolName, rawArgs: unknown): Promise<unknown> {
  switch (name) {
    case 'search_players':
      return searchPlayers(deps, parseInput(SearchPlayersInput, rawArgs));
    case 'get_player_profile':
      return getPlayerProfile(deps, parseInput(GetPlayerProfileInput, rawArgs));
    case 'get_player_stats':
      return getPlayerStats(deps, parseInput(GetPlayerStatsInput, rawArgs));
    case 'compare_players':
      return comparePlayers(deps, parseInput(ComparePlayersInput, rawArgs));
    case 'get_data_coverage':
      return getDataCoverage(deps, parseInput(GetDataCoverageInput, rawArgs));
  }
}
