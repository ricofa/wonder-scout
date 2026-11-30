import { eq } from 'drizzle-orm';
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
