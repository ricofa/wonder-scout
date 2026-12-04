import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { dataSnapshots } from '../schema/index.js';
import type { SourcePermission } from './contracts.js';

type DataSnapshot = typeof dataSnapshots.$inferSelect;

/** Explicit owner-granted scope. Staging ingestion never carries it; only an activation review may add it. */
export const ACTIVATION_SCOPE = 'activation';

/**
 * Review records that must all exist before a staged snapshot can become active. These gate the snapshot's
 * authorization and validation only. Per-player eligibility (verified DOB, age, minutes, peer counts) is
 * enforced later by scoring, so this guard does not depend on whether any current data is eligible.
 */
export interface ActivationGates {
  reviewer: string;
  reviewedAt: string;
  evidenceRef: string;
  /** B3: every identity link used by the snapshot has a recorded human review decision. */
  identityReviewRecorded: true;
  /** B4: provider counting rules for the snapshot's metrics were validated against a recorded sample. */
  metricValidationRecorded: true;
  /** Owner-approved methodology: 900-minute floor, minimum peers, weights and percentile method. */
  methodologyApproved: true;
}

export class ActivationRefusal extends Error {}

function refuse(reason: string): never {
  throw new ActivationRefusal(`activation refused: ${reason}`);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Moves one staged or validated snapshot to `active`. Refuses unless the permission carries the activation scope,
 * is bound to this snapshot's manifest checksum, and every gate record is present. Rejected or already-active
 * snapshots are never changed. The active-snapshot triggers take over from here.
 */
export async function activateSnapshot(
  db: Db,
  snapshotId: string,
  permission: SourcePermission | undefined,
  gates: ActivationGates,
): Promise<DataSnapshot> {
  if (permission === undefined) refuse('no source permission');
  if (!permission.scopes.includes(ACTIVATION_SCOPE)) refuse(`permission lacks the ${ACTIVATION_SCOPE} scope`);
  if (!nonEmpty(permission.reviewer) || !nonEmpty(permission.evidenceRef)) refuse('permission lacks reviewer or evidence reference');
  if (!nonEmpty(gates.reviewer) || !nonEmpty(gates.reviewedAt) || !nonEmpty(gates.evidenceRef)) refuse('gate review lacks reviewer, date or evidence reference');
  if (gates.identityReviewRecorded !== true) refuse('identity review (B3) not recorded');
  if (gates.metricValidationRecorded !== true) refuse('metric counting-rule validation (B4) not recorded');
  if (gates.methodologyApproved !== true) refuse('methodology not approved');

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(dataSnapshots).where(eq(dataSnapshots.id, snapshotId)).for('update');
    if (!row) refuse('snapshot not found');
    if (row.status !== 'staging' && row.status !== 'validated') refuse(`snapshot status is ${row.status}`);
    if (permission.manifestChecksum !== row.sourceChecksum) refuse('permission is not bound to this snapshot manifest');
    const [updated] = await tx
      .update(dataSnapshots)
      .set({ status: 'active', activatedAt: new Date() })
      .where(eq(dataSnapshots.id, snapshotId))
      .returning();
    if (!updated) refuse('snapshot update failed');
    return updated;
  });
}
