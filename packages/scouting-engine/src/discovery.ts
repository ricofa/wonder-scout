import { parseIsoDate } from './age.js';
import { checkDob, checkMinutes } from './eligibility.js';
import { ScoutingInputError } from './errors.js';
import { compareStrings } from './fingerprint.js';
import type { AbstentionCode, PlayerAbstention, PlayerExclusion, PlayerRecord, SeasonCode } from './types.js';

/**
 * What discovery reads from a player. Discovery cites no metric and no minutes record, so an aggregate season total (many
 * source rows) is valid here. Scoring keeps the stricter `PlayerRecord`, which cites one record per value.
 */
export type DiscoveryPlayer = Pick<PlayerRecord, 'playerId' | 'season' | 'position' | 'dob'> & { minutes: { value: number | null } };

/**
 * Position-first discovery (Prompt 23I). Lists players whose exact position label is in the requested set, who meet
 * the age range on a verified DOB, and who meet the minutes floor. It needs no tactical role and never scores anyone,
 * so a candidate can be discovered without any role fit. The DOB, age and minutes checks are the scoring checks.
 */

export interface DiscoveryQuery {
  season: SeasonCode;
  /** Exact source labels, for example DMC. Family-to-label mapping is the caller's job (shared FAMILY_EXACT_LABELS). */
  positions: readonly string[];
  evaluationDate: string;
  ageMin: number;
  ageMax: number;
  minMinutes: number;
}

export interface DiscoveredPlayer {
  playerId: string;
  position: string;
  minutes: number;
  age: number;
}

export interface DiscoveryOutput {
  candidates: DiscoveredPlayer[];
  exclusions: PlayerExclusion[];
  abstentions: PlayerAbstention[];
}

export function discoverCandidates(players: readonly DiscoveryPlayer[], query: DiscoveryQuery): DiscoveryOutput {
  if (query.positions.length === 0) throw new ScoutingInputError('query_invalid', 'positions must not be empty');
  if (!Number.isInteger(query.minMinutes) || query.minMinutes < 0) {
    throw new ScoutingInputError('query_invalid', 'minMinutes must be a non-negative integer');
  }
  const evaluationDate = parseIsoDate(query.evaluationDate);
  if (evaluationDate === null) throw new ScoutingInputError('query_invalid', 'evaluationDate is not a real calendar date');

  const ordered = [...players].sort((a, b) => compareStrings(a.playerId, b.playerId));
  const candidates: DiscoveredPlayer[] = [];
  const exclusions: PlayerExclusion[] = [];
  const abstentions: PlayerAbstention[] = [];

  for (const player of ordered) {
    if (player.season !== query.season || !query.positions.includes(player.position)) continue;
    const dob = checkDob(player.dob, evaluationDate);
    if (!dob.ok) {
      abstentions.push(abstain(player.playerId, dob.code, dob.detail));
      continue;
    }
    if (dob.age < query.ageMin || dob.age > query.ageMax) {
      exclusions.push({ playerId: player.playerId, code: 'age_out_of_range' });
      continue;
    }
    const minutes = checkMinutes(player.minutes);
    if (!minutes.ok) {
      abstentions.push(abstain(player.playerId, 'invalid_minutes', minutes.detail));
      continue;
    }
    if (minutes.value < query.minMinutes) {
      exclusions.push({ playerId: player.playerId, code: 'below_minimum_minutes' });
      continue;
    }
    candidates.push({ playerId: player.playerId, position: player.position, minutes: minutes.value, age: dob.age });
  }
  return { candidates, exclusions, abstentions };
}

function abstain(playerId: string, code: AbstentionCode, detail: string): PlayerAbstention {
  return { playerId, outcome: 'insufficient_evidence', code, metricKey: null, detail };
}
