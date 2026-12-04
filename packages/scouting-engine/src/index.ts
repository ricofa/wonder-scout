export { completedAge, isLeapYear, parseIsoDate, compareDates, type CalendarDate } from './age.js';
export { checkDob, checkMinutes, type DobCheck, type MinutesCheck } from './eligibility.js';
export { checkMetric, type MetricCheck } from './normalize.js';
export { midRankPercentile, round2 } from './percentile.js';
export { canonicalJson, sha256Hex } from './fingerprint.js';
export { ScoutingConfigError, ScoutingInputError } from './errors.js';
export {
  ADVANCED_PLAYMAKER,
  INSIDE_FORWARD,
  POLICY_MIN_PEER_COUNT,
  ROLE_REGISTRY,
  validateRoleDefinition,
} from './roles/definitions.js';
export { evaluateScouting } from './evaluate.js';
export {
  ENGINE_CONTRACT_VERSION,
  toScoutingEngineResponse,
  type EngineDataPort,
  type ScoutingEngineRequest,
  type ScoutingEngineResponse,
} from './contract.js';
export {
  ENGINE_PROVENANCE,
  PROVIDER_PROVENANCE,
  type PlayerDataProvenance,
  ENGINE_VERSION,
  type AbstentionCode,
  type DobRecord,
  type EngineProvenance,
  type AggregateEvidence,
  type EvidenceRef,
  type ExclusionCode,
  type MetricInput,
  type MetricKind,
  type MetricRequirement,
  type PeerPoolSummary,
  type PlayerAbstention,
  type PlayerExclusion,
  type PlayerRecord,
  type RoleDefinition,
  type RoleDirection,
  type RoleStatus,
  type RunAbstention,
  type RunOutcome,
  type ScoredCandidate,
  type ScoutingQuery,
  type ScoutingRunOutput,
  type SeasonCode,
  type SourceId,
} from './types.js';
export { discoverCandidates, type DiscoveryPlayer, type DiscoveryQuery, type DiscoveryOutput, type DiscoveredPlayer } from './discovery.js';
