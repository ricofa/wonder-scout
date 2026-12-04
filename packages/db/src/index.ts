export * from './client.js';
export * from './schema/index.js';
export * from './repositories/index.js';
// Synthetic seed: named exports only. scouting-service regression tests use them to check the seeded snapshots against
// the engine contract. Nothing here reads real data.
export {
  seedSynthetic,
  SYNTHETIC_NAMESPACE,
  type SeedReport,
} from './seed/index.js';
export {
  SYNTHETIC_AMC_METRIC_KEYS,
  SYNTHETIC_IMPORT_VERSION,
  SYNTHETIC_POSITION_CODE,
  SYNTHETIC_POSITION_SOURCE_FILE,
  SYNTHETIC_SEASONS,
  buildSyntheticFixture,
  fixtureChecksum,
} from './seed/synthetic.js';
export { runMigrations } from './scripts/migrate.js';
export {
  ACTIVATION_SCOPE,
  ActivationRefusal,
  activateSnapshot,
  activationEvidenceChecksum,
  amendActivationCapabilities,
  dobPopulationChecksum,
  verifiedDobPopulation,
  type ApprovedPlayer,
  type ActivationEvidence,
  type ActivationGates,
  type AmendedActivationEvidence,
  type GateBCapability,
} from './ingestion/activation.js';
