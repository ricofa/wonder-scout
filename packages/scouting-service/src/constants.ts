import { ENGINE_CONTRACT_VERSION, ENGINE_VERSION, type SeasonCode, type SourceId } from '@wonderscout/scouting-engine';

/** Namespace of every metric definition this service accepts. Any other namespace is treated as real data and blocked. */
export const SYNTHETIC_NAMESPACE = 'synthetic-fixture';

/** Every data source this service accepts must carry this URI prefix (synthetic fixtures only in this milestone). */
export const SYNTHETIC_URI_PREFIX = 'urn:wonderscout:synthetic:';

/** Source file under which modal-position records are stored: one record per player and season. */
export const POSITION_SOURCE_FILE = 'synthetic-positions';
/** Source file of the identity-context records that carry a provider player's exact position. */
export const IDENTITY_CONTEXT_FILE = 'source-identity-context';

/** Row key of a position record: `position:<playerId>:<seasonCode>`. */
export const POSITION_ROW_KEY_PATTERN =
  /^position:(?<playerId>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(?<season>\d{4}-\d{2})$/;

/** Metric key whose observation provides the player's minutes provenance. */
export const MINUTES_METRIC_KEY = 'minutes';

/** Source family the engine sees for synthetic records (engine SourceId). */
export const ENGINE_SOURCE: SourceId = 'synthetic';

/** Scorer version stored with every run: engine release and contract version. */
export const SCORER_VERSION = `scouting-engine@${ENGINE_VERSION}+contract@${ENGINE_CONTRACT_VERSION}`;

export const SUPPORTED_SEASONS: readonly SeasonCode[] = ['2025-26', '2026-27'];

export function isSeasonCode(value: string): value is SeasonCode {
  return (SUPPORTED_SEASONS as readonly string[]).includes(value);
}

/** The Gate B capability that lets real (provider) data be read for position-first discovery. */
export const DISCOVERY_CAPABILITY = 'discovery';

/**
 * The LLM-processing capability (Prompt 24B). Real-data reads for an Agent assessment require it. It never enables
 * tactical scoring: that stays under `tactical-scoring:<role>`, which is still blocked.
 */
export const ASSESSMENT_CAPABILITY = 'assessment';

/** Provider match-level files. A provider season total is the sum of these rows, so it cites all of them. */
export const PROVIDER_MATCH_FILES = ['player_match_stats.parquet'] as const;
