import type { AggregateEvidence } from '@wonderscout/scouting-engine';
import type { Db } from '@wonderscout/db';
import { listExternalIdsForPlayers, listSourceRecords } from '@wonderscout/db';
import { PROVIDER_MATCH_FILES } from './constants.js';

/**
 * Aggregate provenance for provider data (Prompt 23I-J, reused by the assessment read in 25B). A provider season total
 * is built from match rows, so it cites every match row its player contributed. A partial, foreign or single-row
 * citation is refused. The rule is shared by discovery and the assessment mapper so neither can drift.
 */

export interface MatchRowRef {
  id: string;
  sourceFile: string;
  sourceRowKey: string;
}

export interface ExternalIdRef {
  playerId: string;
  externalId: string;
  sourceNamespace: string;
}

/** The provider match rows and external ids a season total is checked against. */
export interface ProviderAggregateSources {
  matchRows: readonly MatchRowRef[];
  externalIds: readonly ExternalIdRef[];
}

export type { AggregateEvidence };

/** The match rows a player owns in one namespace: row keys carry the external id as a prefix. Sorted. */
export function ownedMatchRows(
  playerId: string,
  matchRows: readonly MatchRowRef[],
  externalIds: readonly ExternalIdRef[],
  namespace: string | undefined,
): string[] {
  const keys = externalIds.filter((e) => e.playerId === playerId && e.sourceNamespace === namespace).map((e) => `${e.externalId}:`);
  if (keys.length === 0) return [];
  return matchRows
    .filter((r) => (PROVIDER_MATCH_FILES as readonly string[]).includes(r.sourceFile) && keys.some((k) => r.sourceRowKey.startsWith(k)))
    .map((r) => r.id)
    .sort();
}

/** Loads the provider match rows and external ids needed to check aggregate citations for these players. */
export async function loadProviderAggregateSources(
  db: Db,
  snapshotId: string,
  seasonId: string,
  playerIds: readonly string[],
): Promise<ProviderAggregateSources> {
  const files = await Promise.all(PROVIDER_MATCH_FILES.map((f) => listSourceRecords(db, { snapshotId, sourceFile: f })));
  const matchRows = files.flat().map((r) => ({ id: r.id, sourceFile: r.sourceFile, sourceRowKey: r.sourceRowKey }));
  const externalIds = await listExternalIdsForPlayers(db, { seasonId, playerIds: [...playerIds] });
  return { matchRows, externalIds };
}
