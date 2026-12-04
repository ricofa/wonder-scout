import { PROVIDER_PROVENANCE, type DobRecord, type MetricInput, type PlayerDataProvenance, type PlayerRecord, type SeasonCode } from '@wonderscout/scouting-engine';
import {
  ENGINE_SOURCE,
  MINUTES_METRIC_KEY,
  POSITION_ROW_KEY_PATTERN,
  SYNTHETIC_NAMESPACE,
  isSeasonCode,
} from './constants.js';
import { ScoutingServiceError } from './errors.js';
import { ownedMatchRows, type AggregateEvidence, type ProviderAggregateSources } from './aggregate-provenance.js';

/**
 * Pure mapping from stored snapshot rows to engine input. No database access, no clock, no randomness.
 *
 * Provenance rules:
 * - Minutes take their source record from the `minutes` observation, and must equal the stat row's minutes.
 * - A metric value must cite exactly one source record. A null metric carries its null reason and no record.
 * - Position comes from the position source record of the player-season (a stored text value, not a tactical role).
 * - A verified DOB is passed with its evidence reference (`players.dob_source_ref`). Any other DOB status carries no
 *   date, so the engine abstains on it and never infers an age.
 */

export type DobVerification = 'verified' | 'unverified_source_value' | 'missing' | 'invalid';

export interface StatRowInput {
  playerId: string;
  minutes: number;
  positionGroup: string | null;
}

export interface PlayerInput {
  id: string;
  birthDate: string | null;
  dobVerificationStatus: DobVerification;
  dobSourceRef: string | null;
}

export interface ObservationInput {
  /** The stored aggregation rule of the metric (season totals), so evidence can state how the value was built. */
  aggregationPolicy?: string | undefined;
  playerId: string;
  metricKey: string;
  sourceNamespace: string;
  metricDefinitionId: string;
  metricVersion: number;
  unit: string;
  formula: string;
  calculationVersion: string;
  value: number | null;
  nullReason: string | null;
  sourceRecordIds: readonly string[];
}

export interface PositionRecordInput {
  /** Id of the source record row. */
  id: string;
  sourceRowKey: string;
  rawValue: string | null;
  /** Set by provider loaders, which cite the player directly. Synthetic rows carry the player in their row key instead. */
  playerId?: string | undefined;
}

export interface SnapshotInputs {
  snapshotId: string;
  seasonCode: string;
  /** Ids of every source record that belongs to this snapshot. Any citation outside this set is refused. */
  snapshotSourceRecordIds: readonly string[];
  statRows: readonly StatRowInput[];
  players: readonly PlayerInput[];
  observations: readonly ObservationInput[];
  positionRecords: readonly PositionRecordInput[];
}

/** Audit trail for one mapped player: which stored records each engine input came from. */
export interface PlayerProvenance {
  positionSourceRecordId: string;
  minutesSourceRecordId: string;
  /** Reviewed evidence reference of a verified DOB, or null when the DOB is not verified. */
  dobEvidenceRef: string | null;
}

export interface MetricDefinitionRef {
  metricDefinitionId: string;
  metricKey: string;
  metricVersion: number;
  unit: string;
  formula: string;
  calculationVersion: string;
}

export interface MappedSnapshot {
  players: PlayerRecord[];
  provenanceByPlayer: ReadonlyMap<string, PlayerProvenance>;
  metricDefinitions: MetricDefinitionRef[];
}

/** `provenance` is the source's real label: real rows stay `provider-data` and are never reported as synthetic. */
export interface MappingOptions {
  /**
   * Provider-data only: the match rows and external ids season totals are checked against. Required whenever the
   * provenance is provider data; a provider citation is refused without them.
   */
  providerAggregates?: ProviderAggregateSources | undefined;
  /**
   * Provider-data only: the one metric namespace the caller is authorized to read (for discovery, the namespace shared by
   * every observation of the approved snapshot). Undefined means no provider namespace is accepted.
   */
  acceptedProviderNamespace?: string | undefined;
}

/** Validated, keyed view of one snapshot's rows. Shared by the scoring mapper and the discovery population. */
export interface SnapshotIndex {
  season: SeasonCode;
  statByPlayer: Map<string, StatRowInput>;
  playerById: Map<string, PlayerInput>;
  observationsByPlayer: Map<string, Map<string, ObservationInput>>;
  positionByPlayer: Map<string, { code: string; sourceRecordId: string }>;
}

export function indexSnapshot(input: SnapshotInputs, provenance: PlayerDataProvenance, options: MappingOptions): SnapshotIndex {
  assertCitationsStayInSnapshot(input);
  if (!isSeasonCode(input.seasonCode)) {
    fail(`season ${input.seasonCode} is not a season the engine supports`);
  }
  const season: SeasonCode = input.seasonCode;

  const statByPlayer = new Map<string, StatRowInput>();
  for (const row of input.statRows) {
    if (statByPlayer.has(row.playerId)) fail(`duplicate stat row for player ${row.playerId}`);
    if (!Number.isInteger(row.minutes) || row.minutes < 0) {
      fail(`player ${row.playerId} has minutes that are not a non-negative integer`);
    }
    statByPlayer.set(row.playerId, row);
  }

  const playerById = new Map<string, PlayerInput>();
  for (const player of input.players) playerById.set(player.id, player);

  const observationsByPlayer = new Map<string, Map<string, ObservationInput>>();
  for (const observation of input.observations) {
    // Metric-level namespace guard. Synthetic fixtures read only the synthetic namespace. Provider data reads only the
    // single namespace the caller was approved for (discovery on an approved snapshot). Everything else is refused.
    const accepted =
      provenance === PROVIDER_PROVENANCE
        ? options.acceptedProviderNamespace !== undefined && observation.sourceNamespace === options.acceptedProviderNamespace
        : observation.sourceNamespace === SYNTHETIC_NAMESPACE;
    if (!accepted) {
      const allowed = provenance === PROVIDER_PROVENANCE ? (options.acceptedProviderNamespace ?? 'none approved') : SYNTHETIC_NAMESPACE;
      throw new ScoutingServiceError(
        'real_data_blocked',
        `metric ${observation.metricKey} belongs to namespace "${observation.sourceNamespace}"; only "${allowed}" is accepted`,
      );
    }
    if (!statByPlayer.has(observation.playerId)) {
      fail(`observation ${observation.metricKey} references player ${observation.playerId} with no stat row in this snapshot`);
    }
    const perPlayer = observationsByPlayer.get(observation.playerId) ?? new Map<string, ObservationInput>();
    if (perPlayer.has(observation.metricKey)) {
      fail(`duplicate observation ${observation.metricKey} for player ${observation.playerId}`);
    }
    perPlayer.set(observation.metricKey, observation);
    observationsByPlayer.set(observation.playerId, perPlayer);
  }

  const positionByPlayer = new Map<string, { code: string; sourceRecordId: string }>();
  for (const record of input.positionRecords) {
    let playerId: string | undefined;
    if (record.playerId !== undefined) {
      playerId = record.playerId;
    } else {
      const match = POSITION_ROW_KEY_PATTERN.exec(record.sourceRowKey);
      const recordSeason = match?.groups?.['season'];
      playerId = match?.groups?.['playerId'];
      if (!playerId || !recordSeason) fail(`position record ${record.id} has an unexpected row key`);
      if (recordSeason !== season) fail(`position record for ${recordSeason} found in a ${season} snapshot`);
    }
    if (!statByPlayer.has(playerId)) fail(`position record for player ${playerId} with no stat row in this snapshot`);
    if (positionByPlayer.has(playerId)) fail(`duplicate position record for player ${playerId}`);
    const code = record.rawValue?.trim() ?? '';
    if (code === '') fail(`position record for player ${playerId} has no position code`);
    positionByPlayer.set(playerId, { code, sourceRecordId: record.id });
  }

  return { season, statByPlayer, playerById, observationsByPlayer, positionByPlayer };
}

export function mapSnapshotToPlayerRecords(
  input: SnapshotInputs,
  provenance: PlayerDataProvenance = 'synthetic-fixture',
  options: MappingOptions = {},
): MappedSnapshot {
  const { season, statByPlayer, playerById, observationsByPlayer, positionByPlayer } = indexSnapshot(input, provenance, options);

  const players: PlayerRecord[] = [];
  const provenanceByPlayer = new Map<string, PlayerProvenance>();
  const definitions = new Map<string, MetricDefinitionRef>();

  for (const playerId of [...statByPlayer.keys()].sort()) {
    const stat = statByPlayer.get(playerId);
    if (!stat) fail(`unreachable: stat row for ${playerId} vanished`);
    const player = playerById.get(playerId);
    if (!player) fail(`player ${playerId} has a stat row but no player record`);
    const observed = observationsByPlayer.get(playerId) ?? new Map<string, ObservationInput>();

    const minutesObservation = observed.get(MINUTES_METRIC_KEY);
    if (!minutesObservation) fail(`player ${playerId} has no minutes observation`);
    if (minutesObservation.value === null) fail(`player ${playerId} has unobserved minutes; a stat row requires minutes`);
    if (minutesObservation.value !== stat.minutes) {
      fail(`player ${playerId}: minutes observation ${minutesObservation.value} differs from stat row ${stat.minutes}`);
    }
    const minutesCitation = citationFor(minutesObservation, playerId, provenance, options);
    const minutesSourceRecordId = minutesCitation.sourceRecordId;

    const position = positionByPlayer.get(playerId);
    if (!position) {
      // Provider players without an exact position have no family, so they are left out of the mapped set rather
      // than failing the snapshot. Synthetic snapshots must still carry a position for every player.
      if (provenance === PROVIDER_PROVENANCE) continue;
      fail(`player ${playerId} has no position record in this snapshot`);
    }

    const metrics: Record<string, MetricInput> = {};
    for (const [metricKey, observation] of observed) {
      recordDefinition(definitions, observation);
      if (metricKey === MINUTES_METRIC_KEY) continue;
      metrics[metricKey] = metricInputFor(observation, provenance, options);
    }

    players.push({
      provenance,
      playerId,
      season,
      position: position.code,
      source: ENGINE_SOURCE,
      minutes: {
        value: stat.minutes,
        sourceRecordId: minutesSourceRecordId,
        ...(minutesCitation.aggregate === undefined ? {} : { aggregate: minutesCitation.aggregate }),
      },
      dob: dobFor(player),
      metrics,
    });
    provenanceByPlayer.set(playerId, {
      positionSourceRecordId: position.sourceRecordId,
      minutesSourceRecordId,
      dobEvidenceRef: player.dobVerificationStatus === 'verified' ? player.dobSourceRef : null,
    });
  }

  return {
    players,
    provenanceByPlayer,
    metricDefinitions: [...definitions.values()].sort((a, b) => a.metricKey.localeCompare(b.metricKey)),
  };
}

interface Citation {
  /** The anchor record the engine keeps as its single evidence pointer. */
  sourceRecordId: string;
  /** Present for provider aggregates: every contributing record, checked complete. */
  aggregate?: AggregateEvidence;
}

/**
 * Evidence for one observed value. Synthetic data cites exactly one record. Provider season totals must cite every
 * match row the player owns (the 23I-J rule, shared with discovery); a partial or foreign citation is refused. When no
 * match row is owned, exactly one record must be cited.
 */
function citationFor(observation: ObservationInput, playerId: string, provenance: PlayerDataProvenance, options: MappingOptions): Citation {
  if (provenance !== PROVIDER_PROVENANCE) return { sourceRecordId: singleSourceRecord(observation, playerId) };
  const sources = options.providerAggregates;
  if (sources === undefined) fail(`player ${playerId}: provider aggregate sources were not loaded for ${observation.metricKey}`);
  const cited = [...observation.sourceRecordIds].sort();
  const owned = ownedMatchRows(playerId, sources.matchRows, sources.externalIds, options.acceptedProviderNamespace);
  if (owned.length > 0) {
    if (cited.length !== owned.length || cited.some((id, i) => id !== owned[i])) {
      fail(`player ${playerId}: metric ${observation.metricKey} cites ${cited.length} of ${owned.length} match rows; a season total must cite all of them`);
    }
  } else if (cited.length !== 1) {
    fail(`player ${playerId}: metric ${observation.metricKey} must cite exactly one source record`);
  }
  const anchor = cited[0];
  if (anchor === undefined) fail(`player ${playerId}: metric ${observation.metricKey} cites no source record`);
  return {
    sourceRecordId: anchor,
    aggregate: { sourceRecordIds: cited, matchRowCount: owned.length, aggregationPolicy: observation.aggregationPolicy ?? null },
  };
}

function metricInputFor(observation: ObservationInput, provenance: PlayerDataProvenance, options: MappingOptions): MetricInput {
  if (observation.value === null) {
    if (observation.sourceRecordIds.length > 0) {
      fail(`metric ${observation.metricKey} is unobserved but cites source records`);
    }
    if (!observation.nullReason) fail(`metric ${observation.metricKey} is unobserved without a null reason`);
    return { value: null, source: ENGINE_SOURCE, sourceRecordId: null, nullReason: observation.nullReason };
  }
  const citation = citationFor(observation, observation.playerId, provenance, options);
  return {
    value: observation.value,
    source: ENGINE_SOURCE,
    sourceRecordId: citation.sourceRecordId,
    ...(citation.aggregate === undefined ? {} : { aggregate: citation.aggregate }),
  };
}

/** The engine cites one record per value. Multi-source metrics are not supported in this milestone. */
function singleSourceRecord(observation: ObservationInput, playerId: string): string {
  const [only] = observation.sourceRecordIds;
  if (observation.sourceRecordIds.length !== 1 || only === undefined) {
    fail(`player ${playerId}: metric ${observation.metricKey} must cite exactly one source record`);
  }
  return only;
}

export function dobFor(player: PlayerInput): DobRecord {
  switch (player.dobVerificationStatus) {
    case 'verified': {
      if (!player.birthDate || !player.dobSourceRef) {
        fail(`player ${player.id}: verified DOB without a date or evidence reference`);
      }
      return { status: 'verified', isoDate: player.birthDate, sourceRecordId: player.dobSourceRef };
    }
    case 'unverified_source_value':
      return { status: 'unverified_source_value', isoDate: null, sourceRecordId: null };
    case 'missing':
      return { status: 'missing', sourceRecordId: null };
    case 'invalid':
      return { status: 'invalid', rawValue: null, sourceRecordId: null };
  }
}

function recordDefinition(definitions: Map<string, MetricDefinitionRef>, observation: ObservationInput): void {
  const existing = definitions.get(observation.metricDefinitionId);
  if (existing) return;
  definitions.set(observation.metricDefinitionId, {
    metricDefinitionId: observation.metricDefinitionId,
    metricKey: observation.metricKey,
    metricVersion: observation.metricVersion,
    unit: observation.unit,
    formula: observation.formula,
    calculationVersion: observation.calculationVersion,
  });
}

function fail(message: string): never {
  throw new ScoutingServiceError('snapshot_inconsistent', message);
}

/**
 * Snapshot integrity: every evidence citation (observations and position records) must name a record of this
 * snapshot. A citation to another snapshot's record means the inputs were mixed, so the run is refused.
 */
function assertCitationsStayInSnapshot(input: SnapshotInputs): void {
  const own = new Set(input.snapshotSourceRecordIds);
  for (const observation of input.observations) {
    for (const id of observation.sourceRecordIds) {
      if (!own.has(id)) {
        fail(`player ${observation.playerId}: metric ${observation.metricKey} cites record ${id} outside snapshot ${input.snapshotId}`);
      }
    }
  }
  for (const record of input.positionRecords) {
    if (!own.has(record.id)) {
      fail(`position record ${record.id} is outside snapshot ${input.snapshotId}`);
    }
  }
}
