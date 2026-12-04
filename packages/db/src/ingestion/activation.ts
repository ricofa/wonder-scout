import { and, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { Db } from '../client.js';
import { dataSnapshots, playerSeasonStats, players } from '../schema/index.js';
import type { SourcePermission } from './contracts.js';

type DataSnapshot = typeof dataSnapshots.$inferSelect;

/** Explicit owner-granted scope. Staging ingestion never carries it; only an activation review may add it. */
export const ACTIVATION_SCOPE = 'activation';

/** One player whose verified DOB the owner reviewed. The activation binds to exactly this set, no more and no less. */
export interface ApprovedPlayer {
  playerId: string;
  birthDate: string;
  dobSourceRef: string;
}

function sortedPopulation(population: readonly ApprovedPlayer[]): ApprovedPlayer[] {
  return population
    .map((p) => ({ playerId: p.playerId, birthDate: p.birthDate, dobSourceRef: p.dobSourceRef }))
    .sort((a, b) => (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}

/** Stable checksum over (player id, DOB, DOB source ref), used to show the approved population is unchanged. */
export function dobPopulationChecksum(population: readonly ApprovedPlayer[]): string {
  const canonical = sortedPopulation(population).map((p) => [p.playerId, p.birthDate, p.dobSourceRef]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * The snapshot's current verified-DOB population: players in the snapshot whose DOB is verified, with their live DOB and
 * source reference. This is the set the owner reviews before approving, and the set discovery re-checks on every read.
 */
export async function verifiedDobPopulation(db: Pick<Db, 'select'>, snapshotId: string): Promise<ApprovedPlayer[]> {
  const rows = await db
    .select({ playerId: players.id, birthDate: players.birthDate, dobSourceRef: players.dobSourceRef })
    .from(playerSeasonStats)
    .innerJoin(players, eq(players.id, playerSeasonStats.playerId))
    .where(and(eq(playerSeasonStats.snapshotId, snapshotId), eq(players.dobVerificationStatus, 'verified')));
  return rows.map((r) => ({ playerId: r.playerId, birthDate: r.birthDate ?? '', dobSourceRef: r.dobSourceRef ?? '' }));
}

/**
 * Capability-specific Gate B approvals. Each capability is approved on its own: general discovery, AI assessment and
 * tactical scoring (per role, for example `tactical-scoring:inside-forward`) are separate decisions.
 */
export type GateBCapability = 'discovery' | 'assessment' | `tactical-scoring:${string}`;

/**
 * Review records that must all exist before a staged snapshot can become active. These gate the snapshot's
 * authorization and validation only. Per-player eligibility (verified DOB, age, minutes, peer counts) is
 * enforced later by discovery and scoring, so this guard does not depend on whether any current data is eligible.
 */
export interface ActivationGates {
  reviewer: string;
  reviewedAt: string;
  evidenceRef: string;
  /** B3: every identity link used by the snapshot has a recorded human review decision. */
  identityReviewRecorded: true;
  /** B4: provider counting rules for the snapshot's metrics were validated against a recorded sample. */
  metricValidationRecorded: true;
  /** Owner-approved methodology: minutes presets, minimum peers, weights and percentile method. */
  methodologyApproved: true;
  /** The capabilities this activation is approved for. Nothing is enabled that is not listed here. */
  capabilities: readonly GateBCapability[];
  /** External LLM processing is authorized for this snapshot. Required before `assessment` can be approved. */
  llmProcessingAuthorized: boolean;
  /**
   * The reviewed population: exactly the snapshot's players with a verified DOB. Activation refuses unless this set
   * matches the snapshot. Discovery later refuses if the verified-DOB population drifts from it, so a new or changed
   * record cannot expand access without renewed approval.
   */
  approvedPopulation: readonly ApprovedPlayer[];
}

/** Stored with the snapshot. The service reads it to decide which capabilities a real snapshot may use. */
export interface ActivationEvidence {
  scopes: readonly string[];
  manifestChecksum: string;
  reviewer: string;
  reviewedAt: string;
  evidenceRef: string;
  identityReviewRecorded: true;
  metricValidationRecorded: true;
  methodologyApproved: true;
  capabilities: readonly GateBCapability[];
  llmProcessingAuthorized: boolean;
  approvedPopulation: readonly ApprovedPlayer[];
  populationChecksum: string;
}

export class ActivationRefusal extends Error {}

function refuse(reason: string): never {
  throw new ActivationRefusal(`activation refused: ${reason}`);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Moves one staged or validated snapshot to `active` and stores its activation evidence. Refuses unless the permission
 * carries the activation scope, is bound to this snapshot's manifest checksum, and every gate record is present.
 * Rejected or already-active snapshots are never changed. The active-snapshot triggers take over from here.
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
  if (gates.capabilities.length === 0) refuse('no capability approved');
  if (gates.capabilities.includes('assessment') && gates.llmProcessingAuthorized !== true) {
    refuse('assessment requires authorized external LLM processing');
  }
  for (const capability of gates.capabilities) {
    if (capability === 'discovery' || capability === 'assessment') continue;
    if (!/^tactical-scoring:[a-z0-9-]+$/.test(capability)) refuse(`unknown capability ${capability}`);
  }
  const approvedIds = new Set<string>();
  for (const p of gates.approvedPopulation) {
    if (!nonEmpty(p.playerId) || !nonEmpty(p.birthDate) || !nonEmpty(p.dobSourceRef)) {
      refuse('approved population entry lacks player id, DOB or DOB source reference');
    }
    if (approvedIds.has(p.playerId)) refuse(`approved population lists player ${p.playerId} twice`);
    approvedIds.add(p.playerId);
  }
  const approved = sortedPopulation(gates.approvedPopulation);

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(dataSnapshots).where(eq(dataSnapshots.id, snapshotId)).for('update');
    if (!row) refuse('snapshot not found');
    if (row.status !== 'staging' && row.status !== 'validated') refuse(`snapshot status is ${row.status}`);
    if (permission.manifestChecksum !== row.sourceChecksum) refuse('permission is not bound to this snapshot manifest');

    const current = await verifiedDobPopulation(tx, snapshotId);
    if (dobPopulationChecksum(current) !== dobPopulationChecksum(approved)) {
      refuse(`approved population (${approved.length}) does not match the snapshot verified-DOB population (${current.length})`);
    }

    const evidence: ActivationEvidence = {
      scopes: [...permission.scopes],
      manifestChecksum: permission.manifestChecksum,
      reviewer: gates.reviewer,
      reviewedAt: gates.reviewedAt,
      evidenceRef: gates.evidenceRef,
      identityReviewRecorded: true,
      metricValidationRecorded: true,
      methodologyApproved: true,
      capabilities: [...gates.capabilities],
      llmProcessingAuthorized: gates.llmProcessingAuthorized,
      approvedPopulation: approved,
      populationChecksum: dobPopulationChecksum(approved),
    };
    const [updated] = await tx
      .update(dataSnapshots)
      .set({ status: 'active', activatedAt: new Date(), activationEvidence: evidence })
      .where(eq(dataSnapshots.id, snapshotId))
      .returning();
    if (!updated) refuse('snapshot update failed');
    return updated;
  });
}

/** Canonical JSON with sorted keys. `jsonb` does not keep key order, so checksums must not depend on it. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Checksum of one activation evidence record, recorded by the amendment that supersedes it. */
export function activationEvidenceChecksum(evidence: unknown): string {
  return createHash('sha256').update(stableStringify(evidence)).digest('hex');
}

/** What an amendment records about the review it supersedes, so the chain of reviews can be verified. */
export interface SupersededReview {
  evidenceChecksum: string;
  reviewer: string;
  reviewedAt: string;
  evidenceRef: string;
  capabilities: readonly GateBCapability[];
  llmProcessingAuthorized: boolean;
}

export type AmendedActivationEvidence = ActivationEvidence & { supersedes: SupersededReview };

/**
 * Extends the approved capabilities of an active snapshot through a new activation review. Atomic: the row is locked,
 * the replaced evidence is written to `snapshot_activation_history` by the database, and the new evidence replaces it
 * in the same transaction. The population must be the one already approved and must still match the snapshot's
 * verified-DOB population, so an amendment cannot widen access to new players. Capabilities can be added, never removed.
 */
export async function amendActivationCapabilities(
  db: Db,
  snapshotId: string,
  permission: SourcePermission | undefined,
  gates: ActivationGates,
): Promise<DataSnapshot> {
  if (permission === undefined) refuse('no source permission');
  if (!permission.scopes.includes(ACTIVATION_SCOPE)) refuse(`permission lacks the ${ACTIVATION_SCOPE} scope`);
  if (!nonEmpty(permission.reviewer) || !nonEmpty(permission.evidenceRef)) refuse('permission lacks reviewer or evidence reference');
  if (!nonEmpty(gates.reviewer) || !nonEmpty(gates.reviewedAt) || !nonEmpty(gates.evidenceRef)) refuse('amendment review lacks reviewer, date or evidence reference');
  if (gates.identityReviewRecorded !== true || gates.metricValidationRecorded !== true || gates.methodologyApproved !== true) {
    refuse('amendment lacks a recorded identity, metric or methodology review');
  }
  if (gates.capabilities.length === 0) refuse('no capability approved');
  if (gates.capabilities.includes('assessment') && gates.llmProcessingAuthorized !== true) {
    refuse('assessment requires authorized external LLM processing');
  }
  // Gate C stays blocked: an amendment may extend discovery and assessment only, never tactical scoring.
  for (const capability of gates.capabilities) {
    if (capability !== 'discovery' && capability !== 'assessment') refuse(`amendment cannot approve ${capability}`);
  }
  const approved = sortedPopulation(gates.approvedPopulation);
  if (approved.length === 0) refuse('amendment must restate the approved population');

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(dataSnapshots).where(eq(dataSnapshots.id, snapshotId)).for('update');
    if (!row) refuse('snapshot not found');
    if (row.status !== 'active') refuse(`amendment requires an active snapshot; snapshot status is ${row.status}`);
    if (permission.manifestChecksum !== row.sourceChecksum) refuse('permission is not bound to this snapshot manifest');
    const prior = row.activationEvidence as ActivationEvidence | null;
    if (prior === null || typeof prior !== 'object') refuse('snapshot has no activation evidence to amend');

    const requested = new Set(gates.capabilities);
    const removed = prior.capabilities.filter((c) => !requested.has(c));
    if (removed.length > 0) refuse('an amendment cannot remove approved capabilities');
    const added = gates.capabilities.filter((c) => !prior.capabilities.includes(c));
    if (added.length === 0) refuse('amendment changes no capability');
    if (approved.length !== prior.approvedPopulation.length || dobPopulationChecksum(approved) !== prior.populationChecksum) {
      refuse('amendment must restate exactly the population already approved');
    }
    const current = await verifiedDobPopulation(tx, snapshotId);
    if (dobPopulationChecksum(current) !== dobPopulationChecksum(approved)) {
      refuse(`approved population (${approved.length}) does not match the snapshot verified-DOB population (${current.length})`);
    }

    const supersedes: SupersededReview = {
      evidenceChecksum: activationEvidenceChecksum(prior),
      reviewer: prior.reviewer,
      reviewedAt: prior.reviewedAt,
      evidenceRef: prior.evidenceRef,
      capabilities: [...prior.capabilities],
      llmProcessingAuthorized: prior.llmProcessingAuthorized,
    };
    const evidence: AmendedActivationEvidence = {
      scopes: [...permission.scopes],
      manifestChecksum: permission.manifestChecksum,
      reviewer: gates.reviewer,
      reviewedAt: gates.reviewedAt,
      evidenceRef: gates.evidenceRef,
      identityReviewRecorded: true,
      metricValidationRecorded: true,
      methodologyApproved: true,
      capabilities: [...gates.capabilities],
      llmProcessingAuthorized: gates.llmProcessingAuthorized,
      approvedPopulation: approved,
      populationChecksum: dobPopulationChecksum(approved),
      supersedes,
    };
    const [updated] = await tx
      .update(dataSnapshots)
      .set({ activationEvidence: evidence })
      .where(eq(dataSnapshots.id, snapshotId))
      .returning();
    if (!updated) refuse('snapshot amendment failed');
    return updated;
  });
}
