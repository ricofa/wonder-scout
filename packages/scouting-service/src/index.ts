export { runScouting, createSnapshotDataPort, ENGINE_LEASE_MS, type ScoutingOptions, type ScoutingRequest } from './service.js';
export {
  listRunsForPrincipal,
  getRunForPrincipal,
  getRunStatusForPrincipal,
  getAssessmentForPrincipal,
  getPlayerDossierForPrincipal,
  type PlayerDossier,
  type HistoricalSeasonView,
  type RunSummary,
  type RunDetail,
  type CandidateView,
  type AssessmentView,
  type AssessmentState,
  type RunStatusView,
} from './queries.js';
export {
  saveCandidateToWatchlist,
  listWatchlistForPrincipal,
  updateWatchlistNoteForPrincipal,
  removeWatchlistEntryForPrincipal,
  normalizeNote,
  MAX_NOTE_LENGTH,
  type WatchlistView,
} from './watchlist.js';
export { type ScoutingContext, requirePrincipal, isUuid } from './context.js';
export { loadSnapshotInputs } from './loader.js';
export {
  loadValidatedSnapshot,
  loadMappedSnapshot,
  listSyntheticActiveSnapshots,
  type ValidatedSnapshot,
  type LoadedSnapshot,
} from './read-model.js';
export { buildSyntheticSnapshot, type FixtureOptions, type BuiltSnapshot } from './synthetic/snapshot-builder.js';
export { mapSnapshotToPlayerRecords, type MappedSnapshot, type SnapshotInputs, type PlayerProvenance } from './mapping.js';
export { assertSnapshotActive, assertSyntheticSource, isRegisteredSynthetic } from './guards.js';
export { dataProvenanceFor, loadAssessmentSnapshot } from './read-model.js';
export { persistDiscoveryRun, type PersistedDiscoveryRun, type DiscoveryRunResultStored } from './discovery-run.js';
export { ASSESSMENT_CAPABILITY } from './constants.js';
export { persistRun, type PersistedRun, type PersistOutcome, type StoredRunResult } from './persist.js';
export { ScoutingServiceError, type ScoutingServiceErrorCode } from './errors.js';
export {
  SYNTHETIC_NAMESPACE,
  SYNTHETIC_URI_PREFIX,
  POSITION_SOURCE_FILE,
  SCORER_VERSION,
  SUPPORTED_SEASONS,
} from './constants.js';
export { getScoutingCatalog, metricLabel, resetCatalogCacheForTests } from './catalog.js';
export { runDiscovery, DISCOVERY_CAPABILITY, type DiscoveryResult } from './discovery.js';
export { assertCapabilityPermitted } from './guards.js';
