import { parseIsoDate } from './age.js';
import { checkDob, checkMinutes } from './eligibility.js';
import { ScoutingInputError } from './errors.js';
import { canonicalJson, compareStrings, sha256Hex } from './fingerprint.js';
import { checkMetric } from './normalize.js';
import { midRankPercentile, round2 } from './percentile.js';
import { ROLE_REGISTRY, validateRoleDefinition } from './roles/definitions.js';
import {
  ENGINE_PROVENANCE,
  ENGINE_VERSION,
  type AbstentionCode,
  type EvidenceRef,
  type MetricRequirement,
  type PeerPoolSummary,
  type PlayerAbstention,
  type PlayerExclusion,
  type PlayerRecord,
  type RoleDefinition,
  type RunAbstention,
  type RunOutcome,
  type ScoredCandidate,
  type ScoutingQuery,
  type ScoutingRunOutput,
  type SeasonCode,
  type SourceId,
} from './types.js';

const SEASONS: readonly SeasonCode[] = ['2025-26', '2026-27'];
const MIN_AGE_BOUND = 16;
const MAX_AGE_BOUND = 25;

interface PeerEntry {
  playerId: string;
  value: number;
}

interface PeerPool {
  position: string;
  source: SourceId;
  metricKey: string;
  entries: PeerEntry[];
}

interface MetricPart {
  requirement: MetricRequirement;
  normalized: number;
  raw: number;
  normalization: EvidenceRef['normalization'];
  sourceRecordId: string;
}

interface ScoredDraft {
  playerId: string;
  position: string;
  minutesPlayed: number;
  age: number;
  fitScore: number;
  evidence: EvidenceRef[];
}

type PlayerStep<T> = { ok: true; value: T } | { ok: false; code: AbstentionCode; metricKey: string | null; detail: string };

/**
 * Deterministic scouting run for one role, one season and one evaluation date.
 *
 * Pure function: same players (in any order), same query and same roles always produce an identical result.
 * Data problems become typed abstentions or exclusions. Malformed query or input throws, because it is a caller bug.
 */
export function evaluateScouting(
  players: readonly PlayerRecord[],
  query: ScoutingQuery,
  roles: readonly RoleDefinition[] = ROLE_REGISTRY,
): ScoutingRunOutput {
  validateQuery(query);
  for (const role of roles) validateRoleDefinition(role);

  const ordered = [...players].sort((a, b) => compareStrings(a.playerId, b.playerId));
  assertPlayerInput(ordered);

  const role = roles.find((candidate) => candidate.id === query.roleId) ?? null;
  const fingerprint = sha256Hex(canonicalJson({ query, role, players: ordered }));
  const header = {
    engineVersion: ENGINE_VERSION,
    provenance: ENGINE_PROVENANCE,
    roleId: query.roleId,
    roleVersion: role?.version ?? null,
    season: query.season,
    evaluationDate: query.evaluationDate,
    inputFingerprint: fingerprint,
  } as const;

  if (role === null) {
    return notSupported(header, { outcome: 'role_not_supported', code: 'role_not_registered' });
  }
  if (role.status === 'disabled') {
    return notSupported(header, { outcome: 'role_not_supported', code: 'role_disabled' });
  }
  if (!role.supportedSeasons.includes(query.season)) {
    return notSupported(header, { outcome: 'role_not_supported', code: 'season_not_supported_for_role' });
  }

  const evaluationDate = parseIsoDate(query.evaluationDate);
  if (evaluationDate === null) {
    throw new ScoutingInputError('query_invalid', 'evaluationDate is not a real calendar date');
  }

  const minutesFloor = Math.max(role.minimumMinutes, query.minMinutes ?? 0);
  const inScope = ordered.filter(
    (player) => player.season === query.season && role.allowedPositions.includes(player.position),
  );
  const pools = buildPeerPools(inScope, role, query.evaluationDate, minutesFloor);

  const drafts: ScoredDraft[] = [];
  const abstentions: PlayerAbstention[] = [];
  const exclusions: PlayerExclusion[] = [];

  for (const player of inScope) {
    const dob = checkDob(player.dob, evaluationDate);
    if (!dob.ok) {
      abstentions.push(abstain(player.playerId, dob.code, null, dob.detail));
      continue;
    }
    if (dob.age < query.ageMin || dob.age > query.ageMax) {
      exclusions.push({ playerId: player.playerId, code: 'age_out_of_range' });
      continue;
    }
    const minutes = checkMinutes(player.minutes);
    if (!minutes.ok) {
      abstentions.push(abstain(player.playerId, 'invalid_minutes', null, minutes.detail));
      continue;
    }
    if (minutes.value < minutesFloor) {
      exclusions.push({ playerId: player.playerId, code: 'below_minimum_minutes' });
      continue;
    }

    const scored = scorePlayer(player, role, minutes.value, dob.age, pools);
    if (scored.ok) {
      drafts.push(scored.value);
    } else {
      abstentions.push(abstain(player.playerId, scored.code, scored.metricKey, scored.detail));
    }
  }

  drafts.sort(compareDrafts);
  const candidates: ScoredCandidate[] = drafts.slice(0, query.limit).map((draft, index) => ({
    rank: index + 1,
    playerId: draft.playerId,
    position: draft.position,
    minutesPlayed: draft.minutesPlayed,
    age: draft.age,
    fitScore: draft.fitScore,
    evidence: draft.evidence,
  }));

  const outcome: RunOutcome = drafts.length > 0 ? 'recommended' : 'insufficient_evidence';
  const runAbstention: RunAbstention | null =
    drafts.length > 0 ? null : { outcome: 'insufficient_evidence', code: 'no_scoreable_candidates' };

  return {
    ...header,
    outcome,
    runAbstention,
    scoredCandidateCount: drafts.length,
    candidates,
    abstentions,
    exclusions,
    peerPools: summarizePools(pools),
  };
}

function validateQuery(query: ScoutingQuery): void {
  const fail = (message: string): never => {
    throw new ScoutingInputError('query_invalid', message);
  };
  if (!SEASONS.includes(query.season)) fail(`season must be one of ${SEASONS.join(', ')}`);
  if (query.roleId.trim() === '') fail('roleId must be non-empty');
  if (parseIsoDate(query.evaluationDate) === null) fail('evaluationDate must be a real YYYY-MM-DD date');
  if (!Number.isInteger(query.ageMin) || !Number.isInteger(query.ageMax)) fail('age bounds must be integers');
  if (query.ageMin < MIN_AGE_BOUND || query.ageMax > MAX_AGE_BOUND || query.ageMin > query.ageMax) {
    fail(`age bounds must satisfy ${MIN_AGE_BOUND} <= ageMin <= ageMax <= ${MAX_AGE_BOUND}`);
  }
  if (query.limit !== 3 && query.limit !== 4 && query.limit !== 5) fail('limit must be 3, 4 or 5');
  if (query.minMinutes !== undefined && (!Number.isInteger(query.minMinutes) || query.minMinutes < 0)) {
    fail('minMinutes must be a non-negative integer');
  }
}

function assertPlayerInput(players: readonly PlayerRecord[]): void {
  const seen = new Set<string>();
  for (const player of players) {
    if (player.provenance !== ENGINE_PROVENANCE) {
      throw new ScoutingInputError('input_invalid', `player ${player.playerId}: only synthetic-fixture provenance is accepted`);
    }
    if (player.playerId.trim() === '' || player.position.trim() === '') {
      throw new ScoutingInputError('input_invalid', 'playerId and position must be non-empty');
    }
    if (seen.has(player.playerId)) {
      throw new ScoutingInputError('input_invalid', `duplicate playerId ${player.playerId}`);
    }
    seen.add(player.playerId);
  }
}

/**
 * Peer population for percentiles: same season (already filtered), same modal position, same source,
 * verified DOB, valid minutes at or above the floor, and a valid metric value. Age range is NOT applied:
 * peers are the comparable population, not the age-filtered candidate list (TDD §4.2 step 3).
 * Unverified or invalid data never enters any distribution.
 */
function buildPeerPools(
  inScope: readonly PlayerRecord[],
  role: RoleDefinition,
  evaluationDate: string,
  minutesFloor: number,
): Map<string, PeerPool> {
  const pools = new Map<string, PeerPool>();
  const evaluation = parseIsoDate(evaluationDate);
  if (evaluation === null) return pools;

  for (const player of inScope) {
    if (!checkDob(player.dob, evaluation).ok) continue;
    const minutes = checkMinutes(player.minutes);
    if (!minutes.ok || minutes.value < minutesFloor) continue;
    for (const requirement of role.requiredMetrics) {
      const check = checkMetric(requirement, player.metrics[requirement.key], player.source, minutes.value);
      if (!check.ok) continue;
      const key = poolKey(player.position, player.source, requirement.key);
      let pool = pools.get(key);
      if (!pool) {
        pool = { position: player.position, source: player.source, metricKey: requirement.key, entries: [] };
        pools.set(key, pool);
      }
      pool.entries.push({ playerId: player.playerId, value: check.normalizedValue });
    }
  }
  return pools;
}

function scorePlayer(
  player: PlayerRecord,
  role: RoleDefinition,
  minutesPlayed: number,
  age: number,
  pools: Map<string, PeerPool>,
): PlayerStep<ScoredDraft> {
  const parts: MetricPart[] = [];

  for (const requirement of role.requiredMetrics) {
    const check = checkMetric(requirement, player.metrics[requirement.key], player.source, minutesPlayed);
    if (!check.ok) {
      return { ok: false, code: check.code, metricKey: requirement.key, detail: check.detail };
    }
    parts.push({
      requirement,
      normalized: check.normalizedValue,
      raw: check.rawValue,
      normalization: check.normalization,
      sourceRecordId: check.sourceRecordId,
    });
  }

  let weightedSum = 0;
  const evidence: EvidenceRef[] = [];
  for (const part of parts) {
    const pool = pools.get(poolKey(player.position, player.source, part.requirement.key));
    const entries = pool?.entries ?? [];
    if (entries.length < role.minimumPeerCount) {
      return {
        ok: false,
        code: 'peer_pool_below_minimum',
        metricKey: part.requirement.key,
        detail: `${entries.length} comparable peers for ${part.requirement.key}; minimum ${role.minimumPeerCount}`,
      };
    }
    const percentile = midRankPercentile(
      part.normalized,
      entries.map((entry) => entry.value),
      part.requirement.direction,
    );
    weightedSum += part.requirement.weight * percentile;
    evidence.push({
      type: 'player_stat',
      playerId: player.playerId,
      season: player.season,
      position: player.position,
      metricKey: part.requirement.key,
      normalization: part.normalization,
      rawValue: part.raw,
      normalizedValue: part.normalized,
      sourceRecordId: part.sourceRecordId,
      minutesSourceRecordId: player.minutes.sourceRecordId,
      minutesPlayed,
      direction: part.requirement.direction,
      percentile: round2(percentile),
      peerCount: entries.length,
    });
  }

  return {
    ok: true,
    value: {
      playerId: player.playerId,
      position: player.position,
      minutesPlayed,
      age,
      fitScore: round2(weightedSum),
      evidence,
    },
  };
}

function poolKey(position: string, source: string, metricKey: string): string {
  return `${position}\u0000${source}\u0000${metricKey}`;
}

function summarizePools(pools: Map<string, PeerPool>): PeerPoolSummary[] {
  return [...pools.keys()]
    .sort(compareStrings)
    .map((key) => {
      const pool = pools.get(key);
      if (!pool) throw new Error('unreachable: pool key vanished');
      return {
        position: pool.position,
        source: pool.source,
        metricKey: pool.metricKey,
        comparableCount: pool.entries.length,
      };
    });
}

function abstain(playerId: string, code: AbstentionCode, metricKey: string | null, detail: string): PlayerAbstention {
  return { playerId, outcome: 'insufficient_evidence', code, metricKey, detail };
}

function compareDrafts(a: ScoredDraft, b: ScoredDraft): number {
  return b.fitScore - a.fitScore || b.minutesPlayed - a.minutesPlayed || compareStrings(a.playerId, b.playerId);
}

function notSupported(
  header: Omit<ScoutingRunOutput, 'outcome' | 'runAbstention' | 'scoredCandidateCount' | 'candidates' | 'abstentions' | 'exclusions' | 'peerPools'>,
  runAbstention: RunAbstention,
): ScoutingRunOutput {
  return {
    ...header,
    outcome: 'role_not_supported',
    runAbstention,
    scoredCandidateCount: 0,
    candidates: [],
    abstentions: [],
    exclusions: [],
    peerPools: [],
  };
}
