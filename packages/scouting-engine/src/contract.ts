import type { PlayerRecord, ScoutingQuery, ScoutingRunOutput, SeasonCode } from './types.js';

/**
 * Integration contract for the next milestone (data adapter + run orchestration). Types only, no runtime I/O.
 *
 * Version 1.0.0 accepts synthetic fixtures only. Real-data input (an authorized snapshot provenance)
 * requires a new contract version, a source-mapping review (data contracts B1 open) and Gate B approval.
 */
export const ENGINE_CONTRACT_VERSION = '1.0.0' as const;

/** Read-only port the next milestone implements over PostgreSQL. The engine itself never calls it. */
export interface EngineDataPort {
  loadPlayerRecords(request: { snapshotId: string; season: SeasonCode }): Promise<readonly PlayerRecord[]>;
}

export interface ScoutingEngineRequest {
  contractVersion: typeof ENGINE_CONTRACT_VERSION;
  /** Identifier of the data snapshot the records came from. Stored with the run for traceability. */
  snapshotId: string;
  query: ScoutingQuery;
}

export interface ScoutingEngineResponse {
  contractVersion: typeof ENGINE_CONTRACT_VERSION;
  snapshotId: string;
  run: ScoutingRunOutput;
}

/** Packages an engine result under the contract. The caller supplies the snapshot id, so the engine never invents one. */
export function toScoutingEngineResponse(snapshotId: string, run: ScoutingRunOutput): ScoutingEngineResponse {
  return { contractVersion: ENGINE_CONTRACT_VERSION, snapshotId, run };
}
