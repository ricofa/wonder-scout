import type { DataSnapshot, DataSource } from '@wonderscout/db';
import { SYNTHETIC_URI_PREFIX } from './constants.js';
import { ScoutingServiceError } from './errors.js';

/** Only an active snapshot is immutable and fully validated, so only it may feed a run. */
export function assertSnapshotActive(snapshot: Pick<DataSnapshot, 'id' | 'status'>): void {
  if (snapshot.status !== 'active') {
    throw new ScoutingServiceError(
      'snapshot_not_active',
      `snapshot ${snapshot.id} is ${snapshot.status}; only active snapshots can be scouted`,
    );
  }
}

/**
 * Real-data blocking. The engine enforces provenance `synthetic-fixture` on its own, but it cannot tell a real
 * source from a synthetic one, so the service refuses anything that is not a permitted, registered synthetic source.
 */
export function assertSyntheticSource(source: Pick<DataSource, 'name' | 'uri' | 'rightsStatus'>): void {
  if (source.rightsStatus !== 'permitted') {
    throw new ScoutingServiceError(
      'real_data_blocked',
      `source "${source.name}" has rights status ${source.rightsStatus}; only permitted synthetic sources are scouted`,
    );
  }
  if (!source.uri.startsWith(SYNTHETIC_URI_PREFIX)) {
    throw new ScoutingServiceError(
      'real_data_blocked',
      `source "${source.name}" is not a registered synthetic fixture; real-data input is blocked in this milestone`,
    );
  }
}

/** Shape of the activation evidence the db layer stores (see activateSnapshot). Checked at runtime, never trusted as typed. */
interface RecordedEvidence {
  manifestChecksum: string;
  capabilities: string[];
  identityReviewRecorded: true;
  metricValidationRecorded: true;
  methodologyApproved: true;
  approvedPopulation: RecordedApprovedPlayer[];
  populationChecksum: string;
}

/** One reviewed player as stored in the activation evidence. */
interface RecordedApprovedPlayer {
  playerId: string;
  birthDate: string;
  dobSourceRef: string;
}

/** Player-level fields the population check reads. Mirrors the snapshot loader's shape. */
export interface PopulationPlayer {
  id: string;
  dobVerificationStatus: string;
  birthDate: string | null;
  dobSourceRef: string | null;
}

/**
 * Fails closed when the snapshot's verified-DOB population is not exactly the population that was approved. Any new
 * verified record, any revoked or changed DOB, and any record missing from the approval all block real-data reads
 * until a renewed approval records the new population.
 */
export function assertApprovedPopulation(
  snapshot: Pick<DataSnapshot, 'id' | 'activationEvidence'>,
  players: readonly PopulationPlayer[],
): void {
  const evidence = readRecordedEvidence(snapshot.activationEvidence);
  if (evidence === null) {
    throw new ScoutingServiceError('real_data_blocked', `snapshot ${snapshot.id} has no recorded activation for real data`);
  }
  const key = (p: { playerId?: string; id?: string; birthDate: string | null; dobSourceRef: string | null }) =>
    JSON.stringify([p.playerId ?? p.id, p.birthDate ?? '', p.dobSourceRef ?? '']);
  const approved = evidence.approvedPopulation.map(key).sort();
  const current = players
    .filter((p) => p.dobVerificationStatus === 'verified')
    .map((p) => key({ id: p.id, birthDate: p.birthDate, dobSourceRef: p.dobSourceRef }))
    .sort();
  if (approved.length !== current.length || approved.some((v, i) => v !== current[i])) {
    throw new ScoutingServiceError(
      'real_data_blocked',
      `verified-DOB population of snapshot ${snapshot.id} differs from the approved population; renewed approval required`,
    );
  }
}

/** The approved capabilities recorded for a snapshot, or null when no valid activation evidence is stored. */
export function recordedCapabilities(snapshot: Pick<DataSnapshot, 'activationEvidence' | 'sourceChecksum'>): readonly string[] | null {
  const evidence = readRecordedEvidence(snapshot.activationEvidence);
  if (evidence === null || evidence.manifestChecksum !== snapshot.sourceChecksum) return null;
  return evidence.capabilities;
}

function readRecordedEvidence(value: unknown): RecordedEvidence | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const ok =
    typeof v.manifestChecksum === 'string' &&
    Array.isArray(v.capabilities) &&
    v.capabilities.every((c) => typeof c === 'string') &&
    v.identityReviewRecorded === true &&
    v.metricValidationRecorded === true &&
    v.methodologyApproved === true &&
    Array.isArray(v.approvedPopulation) &&
    typeof v.populationChecksum === 'string';
  return ok ? (v as unknown as RecordedEvidence) : null;
}

/**
 * Capability guard for one read. A registered synthetic source passes as before. Any other source (real provider data)
 * passes only when it is permitted, its activation evidence is recorded and bound to this manifest, and the requested
 * capability (for example `discovery`) was explicitly approved. Everything else fails closed with real_data_blocked.
 */
export function assertCapabilityPermitted(
  snapshot: Pick<DataSnapshot, 'id' | 'sourceChecksum' | 'activationEvidence'>,
  source: Pick<DataSource, 'name' | 'uri' | 'rightsStatus'>,
  capability: string,
): void {
  if (isRegisteredSynthetic(source)) return;
  const evidence = readRecordedEvidence(snapshot.activationEvidence);
  if (source.rightsStatus !== 'permitted' || evidence === null) {
    throw new ScoutingServiceError('real_data_blocked', `snapshot ${snapshot.id} has no recorded activation for real data`);
  }
  if (evidence.manifestChecksum !== snapshot.sourceChecksum) {
    throw new ScoutingServiceError('real_data_blocked', `activation evidence for snapshot ${snapshot.id} is not bound to its manifest`);
  }
  if (!evidence.capabilities.includes(capability)) {
    throw new ScoutingServiceError('real_data_blocked', `capability ${capability} is not approved for snapshot ${snapshot.id}`);
  }
}

/** True only for a permitted, registered synthetic fixture source. Every other source is provider data. */
export function isRegisteredSynthetic(source: Pick<DataSource, 'name' | 'uri' | 'rightsStatus'>): boolean {
  try {
    assertSyntheticSource(source);
    return true;
  } catch {
    return false;
  }
}
