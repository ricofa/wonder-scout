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
