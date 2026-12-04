import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../client.js';
import { metricDefinitions, metricEvidenceSources, metricObservations } from '../schema/index.js';
import { one } from './util.js';

export type MetricDefinition = typeof metricDefinitions.$inferSelect;
export type MetricObservation = typeof metricObservations.$inferSelect;

export async function defineMetric(db: Db, input: typeof metricDefinitions.$inferInsert): Promise<MetricDefinition> {
  return one(await db.insert(metricDefinitions).values(input).returning(), 'defineMetric');
}

/**
 * Records an observation and links it to the source rows it was derived from, atomically.
 * A missing value must carry a reason; a value must not be coerced to 0 (TDD §3.4).
 */
export async function recordObservation(
  db: Db,
  input: {
    observation: typeof metricObservations.$inferInsert;
    sourceRecordIds: string[];
  },
): Promise<MetricObservation> {
  const hasValue = input.observation.value !== null && input.observation.value !== undefined;
  if (hasValue && input.sourceRecordIds.length === 0) {
    throw new Error('an observed value must cite at least one source record');
  }
  if (!hasValue && input.sourceRecordIds.length > 0) {
    throw new Error('a missing observation must not cite source records');
  }
  return db.transaction(async (tx) => {
    const row = one(await tx.insert(metricObservations).values(input.observation).returning(), 'recordObservation');
    if (input.sourceRecordIds.length > 0) {
      await tx.insert(metricEvidenceSources).values(
        input.sourceRecordIds.map((sourceRecordId) => ({
          metricObservationId: row.id,
          sourceRecordId,
        })),
      );
    }
    return row;
  });
}

export async function listEvidenceSourceIds(db: Db, metricObservationId: string): Promise<string[]> {
  const rows = await db
    .select({ id: metricEvidenceSources.sourceRecordId })
    .from(metricEvidenceSources)
    .where(eq(metricEvidenceSources.metricObservationId, metricObservationId));
  return rows.map((r) => r.id);
}

/** One stored observation with the definition it was calculated under and the source rows it cites. */
export interface SnapshotObservation {
  observationId: string;
  aggregationPolicy: string;
  playerId: string;
  metricKey: string;
  sourceNamespace: string;
  metricDefinitionId: string;
  metricVersion: number;
  unit: string;
  formula: string;
  calculationVersion: string;
  value: number | null;
  nullReason: string | null;
  sourceRecordIds: string[];
}

/**
 * All observations of one snapshot with their definitions and evidence links. Read-only.
 * Evidence is loaded in a second query so an observation with many sources is never duplicated.
 */
export async function listSnapshotObservations(db: Db, snapshotId: string): Promise<SnapshotObservation[]> {
  const rows = await db
    .select({
      observation: metricObservations,
      definition: metricDefinitions,
    })
    .from(metricObservations)
    .innerJoin(metricDefinitions, eq(metricDefinitions.id, metricObservations.metricDefinitionId))
    .where(eq(metricObservations.snapshotId, snapshotId));
  if (rows.length === 0) return [];

  const evidence = await db
    .select({
      observationId: metricEvidenceSources.metricObservationId,
      sourceRecordId: metricEvidenceSources.sourceRecordId,
    })
    .from(metricEvidenceSources)
    .where(
      inArray(
        metricEvidenceSources.metricObservationId,
        rows.map((r) => r.observation.id),
      ),
    );
  const sourcesByObservation = new Map<string, string[]>();
  for (const link of evidence) {
    const list = sourcesByObservation.get(link.observationId) ?? [];
    list.push(link.sourceRecordId);
    sourcesByObservation.set(link.observationId, list);
  }

  return rows.map(({ observation, definition }) => ({
    observationId: observation.id,
    playerId: observation.playerId,
    metricKey: definition.metricKey,
    sourceNamespace: definition.sourceNamespace,
    metricDefinitionId: definition.id,
    metricVersion: definition.version,
    unit: definition.unit,
    formula: definition.formula,
    aggregationPolicy: definition.aggregationPolicy,
    calculationVersion: observation.calculationVersion,
    value: observation.value,
    nullReason: observation.nullReason,
    sourceRecordIds: (sourcesByObservation.get(observation.id) ?? []).sort(),
  }));
}

/** Finds one versioned metric definition. Returns undefined when it has not been registered. */
export async function findMetricDefinition(
  db: Db,
  input: { sourceNamespace: string; metricKey: string; version: number },
): Promise<MetricDefinition | undefined> {
  const [row] = await db
    .select()
    .from(metricDefinitions)
    .where(
      and(
        eq(metricDefinitions.sourceNamespace, input.sourceNamespace),
        eq(metricDefinitions.metricKey, input.metricKey),
        eq(metricDefinitions.version, input.version),
      ),
    )
    .limit(1);
  return row;
}
