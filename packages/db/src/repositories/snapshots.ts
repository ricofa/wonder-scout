import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import { dataSnapshots, playerExternalIds, playerSeasonStats, sourceRecords } from '../schema/index.js';
import { one, required } from './util.js';

export type DataSnapshot = typeof dataSnapshots.$inferSelect;
export type SourceRecord = typeof sourceRecords.$inferSelect;
export type PlayerSeasonStat = typeof playerSeasonStats.$inferSelect;

export const snapshotTransitions: Record<DataSnapshot['status'], readonly DataSnapshot['status'][]> = {
  staging: ['validated', 'rejected'],
  validated: ['active', 'rejected'],
  active: [],
  rejected: [],
};

/**
 * Creates a snapshot in `staging`. Idempotent by (source, season, checksum, import_version): an identical
 * re-import returns the existing row and creates nothing new (TDD §3.2).
 */
export async function createSnapshotIdempotent(
  db: Db,
  input: typeof dataSnapshots.$inferInsert,
): Promise<{ snapshot: DataSnapshot; created: boolean }> {
  const inserted = await db
    .insert(dataSnapshots)
    .values(input)
    .onConflictDoNothing({
      target: [dataSnapshots.sourceId, dataSnapshots.seasonId, dataSnapshots.sourceChecksum, dataSnapshots.importVersion],
    })
    .returning();
  const created = inserted[0];
  if (created) return { snapshot: created, created: true };

  const [existing] = await db
    .select()
    .from(dataSnapshots)
    .where(
      and(
        eq(dataSnapshots.sourceId, input.sourceId),
        eq(dataSnapshots.seasonId, input.seasonId),
        eq(dataSnapshots.sourceChecksum, input.sourceChecksum),
        eq(dataSnapshots.importVersion, input.importVersion),
      ),
    )
    .limit(1);
  return { snapshot: required(existing, 'snapshot conflict target'), created: false };
}

/**
 * Moves a snapshot along staging -> validated -> active (or rejected). The state machine is checked here
 * and the DB trigger forbids changing an active snapshot afterwards.
 */
export async function transitionSnapshot(
  db: Db,
  input: { snapshotId: string; to: DataSnapshot['status']; coverageReportHash?: string },
): Promise<DataSnapshot> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(dataSnapshots)
      .where(eq(dataSnapshots.id, input.snapshotId))
      .for('update')
      .limit(1);
    const snapshot = required(current, `snapshot ${input.snapshotId}`);
    if (!snapshotTransitions[snapshot.status].includes(input.to)) {
      throw new Error(`illegal snapshot transition ${snapshot.status} -> ${input.to}`);
    }
    return one(
      await tx
        .update(dataSnapshots)
        .set({
          status: input.to,
          coverageReportHash: input.coverageReportHash ?? snapshot.coverageReportHash,
          activatedAt: input.to === 'active' ? new Date() : snapshot.activatedAt,
        })
        .where(eq(dataSnapshots.id, input.snapshotId))
        .returning(),
      'transitionSnapshot',
    );
  });
}

export async function addSourceRecords(db: Db, rows: (typeof sourceRecords.$inferInsert)[]): Promise<SourceRecord[]> {
  if (rows.length === 0) return [];
  return db.insert(sourceRecords).values(rows).returning();
}

export async function addPlayerSeasonStats(
  db: Db,
  rows: (typeof playerSeasonStats.$inferInsert)[],
): Promise<PlayerSeasonStat[]> {
  if (rows.length === 0) return [];
  return db.insert(playerSeasonStats).values(rows).returning();
}

export async function listSnapshotScope(db: Db, input: { seasonId: string; snapshotId: string }) {
  return db
    .select()
    .from(playerSeasonStats)
    .where(and(eq(playerSeasonStats.seasonId, input.seasonId), eq(playerSeasonStats.snapshotId, input.snapshotId)));
}

/** Season-scoped stat rows of the given players in one snapshot and season. Read-only. */
export async function listPlayerSeasonStatsForPlayers(
  db: Db,
  input: { seasonId: string; snapshotId: string; playerIds: readonly string[] },
): Promise<PlayerSeasonStat[]> {
  if (input.playerIds.length === 0) return [];
  return db
    .select()
    .from(playerSeasonStats)
    .where(
      and(
        eq(playerSeasonStats.seasonId, input.seasonId),
        eq(playerSeasonStats.snapshotId, input.snapshotId),
        inArray(playerSeasonStats.playerId, [...input.playerIds]),
      ),
    );
}

/**
 * One player's season-scoped stat rows across the given snapshots. Each row keeps its own season and snapshot; nothing
 * is pooled here. Read-only.
 */
export async function listPlayerSeasonStatsHistory(
  db: Db,
  input: { playerId: string; snapshotIds: readonly string[] },
): Promise<PlayerSeasonStat[]> {
  if (input.snapshotIds.length === 0) return [];
  return db
    .select()
    .from(playerSeasonStats)
    .where(
      and(eq(playerSeasonStats.playerId, input.playerId), inArray(playerSeasonStats.snapshotId, [...input.snapshotIds])),
    );
}

/** Counts stat rows for a snapshot. Used by integrity tests to prove a snapshot is not mixed with another. */
export async function countSnapshotRows(db: Db, snapshotId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(playerSeasonStats)
    .where(eq(playerSeasonStats.snapshotId, snapshotId));
  return row?.n ?? 0;
}

/** Snapshots with a given status, newest activation first (ties broken by id). Read-only. */
export async function listSnapshotsByStatus(db: Db, status: DataSnapshot['status']): Promise<DataSnapshot[]> {
  return db
    .select()
    .from(dataSnapshots)
    .where(eq(dataSnapshots.status, status))
    .orderBy(desc(dataSnapshots.activatedAt), dataSnapshots.id);
}

export async function findSnapshotById(db: Db, id: string): Promise<DataSnapshot | undefined> {
  const [row] = await db.select().from(dataSnapshots).where(eq(dataSnapshots.id, id)).limit(1);
  return row;
}

/** Source records of one snapshot, optionally restricted to one source file. Read-only. */
export async function listSourceRecords(
  db: Db,
  input: { snapshotId: string; sourceFile?: string },
): Promise<SourceRecord[]> {
  const where =
    input.sourceFile === undefined
      ? eq(sourceRecords.snapshotId, input.snapshotId)
      : and(eq(sourceRecords.snapshotId, input.snapshotId), eq(sourceRecords.sourceFile, input.sourceFile));
  return db.select().from(sourceRecords).where(where);
}

/** External identifiers of the given players in one season. Used to cite each player's identity-context record. */
export async function listExternalIdsForPlayers(
  db: Db,
  input: { seasonId: string; playerIds: readonly string[] },
): Promise<{ playerId: string; externalId: string; sourceNamespace: string }[]> {
  if (input.playerIds.length === 0) return [];
  return db
    .select({ playerId: playerExternalIds.playerId, externalId: playerExternalIds.externalId, sourceNamespace: playerExternalIds.sourceNamespace })
    .from(playerExternalIds)
    .where(and(eq(playerExternalIds.seasonId, input.seasonId), inArray(playerExternalIds.playerId, [...input.playerIds])));
}
