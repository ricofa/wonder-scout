/**
 * Domain types for the deterministic scouting engine (TDD §4.1, §4.2; prompt 11).
 *
 * The engine is pure: it receives already-loaded player records and a query, and returns a result.
 * It never reads the database, the network, or the clock.
 */

export const ENGINE_VERSION = '0.1.0';

/** Only synthetic fixtures are accepted in this milestone. Real-player input needs a new contract version. */
export const ENGINE_PROVENANCE = 'synthetic-fixture' as const;
export type EngineProvenance = typeof ENGINE_PROVENANCE;

/**
 * Input provenance of a player record. Real provider rows keep their own label so they are never reported as synthetic.
 * Scoring still accepts only `synthetic-fixture` (evaluateScouting enforces it). Discovery accepts both.
 */
export const PROVIDER_PROVENANCE = 'provider-data' as const;
export type PlayerDataProvenance = typeof ENGINE_PROVENANCE | typeof PROVIDER_PROVENANCE;

export type SeasonCode = '2025-26' | '2026-27';
/** `synthetic` is the only source family accepted in this milestone (synthetic fixtures). */
export type SourceId = 'openplay' | 'fpl' | 'synthetic';
export type RoleDirection = 'higher' | 'lower';
export type MetricKind = 'count' | 'rate';

/**
 * Date of birth as delivered by a source. Only `verified` may drive eligibility (TDD §3.5, data contracts).
 * Non-verified variants carry no usable date; their fields are null when the store holds no value.
 */
export type DobRecord =
  | { status: 'verified'; isoDate: string; sourceRecordId: string }
  | { status: 'unverified_source_value'; isoDate: string | null; sourceRecordId: string | null }
  | { status: 'missing'; sourceRecordId: null }
  | { status: 'invalid'; rawValue: string | null; sourceRecordId: string | null };

/**
 * One metric value. `value: null` means "not observed" and is never treated as zero.
 * An observed value must cite its source record; a null value must not. `nullReason` explains why it is null
 * and is carried into abstention detail and the input fingerprint.
 * `source` must match the player's minutes source (no cross-source arithmetic).
 */
/**
 * Provider season total built from match rows (Prompt 25B). `sourceRecordId` on the owning value is the anchor; this
 * carries every contributing record, sorted, and proves the citation is complete.
 */
export interface AggregateEvidence {
  readonly sourceRecordIds: readonly string[];
  readonly matchRowCount: number;
  readonly aggregationPolicy: string | null;
}

export interface MetricInput {
  value: number | null;
  source: SourceId;
  sourceRecordId: string | null;
  nullReason?: string | null;
  aggregate?: AggregateEvidence | undefined;
}

export interface PlayerRecord {
  readonly provenance: PlayerDataProvenance;
  /** Canonical, stable player identifier. Ties in ranking are broken by this value. */
  playerId: string;
  season: SeasonCode;
  /** Modal position label, e.g. AMC. A position label is not a tactical role. */
  position: string;
  source: SourceId;
  minutes: { value: number | null; sourceRecordId: string; aggregate?: AggregateEvidence | undefined };
  dob: DobRecord;
  metrics: Readonly<Record<string, MetricInput>>;
}

export interface MetricRequirement {
  key: string;
  kind: MetricKind;
  direction: RoleDirection;
  /** Weight in the fit score. All weights of a role must sum to 1.0. */
  weight: number;
}

export type RoleStatus = 'provisional' | 'disabled';

/**
 * Whether a role's metric counting rules have been validated on real provider data. Missing means not validated,
 * so a role is never offered on real data by default (fail closed). Synthetic data is unaffected by this field.
 */
export type RealDataScoringStatus = 'validated' | 'not_validated';

export interface RoleDefinition {
  id: string;
  /** Version of the role configuration. Included in every output so results stay reproducible. */
  version: string;
  label: string;
  /** `disabled` roles return `role_not_supported` and never score. */
  status: RoleStatus;
  allowedPositions: readonly string[];
  supportedSeasons: readonly SeasonCode[];
  requiredMetrics: readonly MetricRequirement[];
  minimumMinutes: number;
  minimumPeerCount: number;
  /** Real-data gate. Absent is treated as `not_validated`. */
  realDataScoring?: RealDataScoringStatus;
}

export interface ScoutingQuery {
  season: SeasonCode;
  roleId: string;
  /** ISO date (YYYY-MM-DD). Age is computed at this date. Supplied by the caller, never the wall clock. */
  evaluationDate: string;
  /** Inclusive bounds. Engine bounds: 16..25 (TDD §4.1). */
  ageMin: number;
  ageMax: number;
  /** Can raise the role minimum but never lower it. */
  minMinutes?: number;
  limit: 3 | 4 | 5;
}

export type ExclusionCode = 'age_out_of_range' | 'below_minimum_minutes';

export type AbstentionCode =
  | 'dob_unverified'
  | 'dob_invalid'
  | 'invalid_minutes'
  | 'missing_metric'
  | 'invalid_metric_value'
  | 'source_mismatch'
  | 'peer_pool_below_minimum';

export type RunOutcome = 'recommended' | 'insufficient_evidence' | 'role_not_supported';

export type RunAbstention =
  | { outcome: 'role_not_supported'; code: 'role_not_registered' | 'role_disabled' | 'season_not_supported_for_role' }
  | { outcome: 'insufficient_evidence'; code: 'no_scoreable_candidates' };

/** Per-player record that the player was eligible-in-scope but could not be scored. Never a fabricated score. */
export interface PlayerAbstention {
  playerId: string;
  outcome: 'insufficient_evidence';
  code: AbstentionCode;
  metricKey: string | null;
  detail: string;
}

/** Per-player record that the player was excluded by a brief filter (age or minutes). */
export interface PlayerExclusion {
  playerId: string;
  code: ExclusionCode;
}

export interface EvidenceRef {
  type: 'player_stat';
  playerId: string;
  season: SeasonCode;
  position: string;
  metricKey: string;
  normalization: 'per90' | 'rate_passthrough';
  /** Source value exactly as delivered. */
  rawValue: number;
  /** Per-90 for counts, unchanged for rates. */
  normalizedValue: number;
  sourceRecordId: string;
  minutesSourceRecordId: string;
  minutesPlayed: number;
  direction: RoleDirection;
  /** Mid-rank percentile in [0, 100], rounded to 2 decimals. */
  percentile: number;
  /** Number of comparable peers that backed this percentile (always >= the role's floor). */
  peerCount: number;
}

export interface ScoredCandidate {
  rank: number;
  playerId: string;
  position: string;
  minutesPlayed: number;
  age: number;
  /** Weighted mean of metric percentiles, 0..100, rounded to 2 decimals. */
  fitScore: number;
  evidence: EvidenceRef[];
}

export interface PeerPoolSummary {
  position: string;
  source: SourceId;
  metricKey: string;
  comparableCount: number;
}

export interface ScoutingRunOutput {
  engineVersion: string;
  provenance: EngineProvenance;
  roleId: string;
  roleVersion: string | null;
  season: SeasonCode;
  evaluationDate: string;
  outcome: RunOutcome;
  runAbstention: RunAbstention | null;
  scoredCandidateCount: number;
  /** Top `limit` scored candidates. Never padded. */
  candidates: ScoredCandidate[];
  abstentions: PlayerAbstention[];
  exclusions: PlayerExclusion[];
  peerPools: PeerPoolSummary[];
  /** SHA-256 over the canonical JSON of query, role definition and player records. */
  inputFingerprint: string;
}
