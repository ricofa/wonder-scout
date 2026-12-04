import {
  ASSESSMENT_CAPABILITY,
  dataProvenanceFor,
  loadAssessmentSnapshot,
  loadSnapshotInputs,
  loadValidatedSnapshot,
  mapSnapshotToPlayerRecords,
  type LoadedSnapshot,
  type ValidatedSnapshot,
} from '@wonderscout/scouting-service';
import type { Db } from '@wonderscout/db';

type Mapped = Pick<LoadedSnapshot, 'inputs' | 'mapped' | 'dataProvenance'>;

/**
 * Loads validated snapshots for the read tools. Every call re-runs the boundary guards, so status and source are
 * always checked fresh. The mapped rows are cached per snapshot id: only active snapshots can reach the cache,
 * and an active snapshot is immutable (database trigger), so a cached mapping cannot go stale.
 */
export class SnapshotReadCache {
  private readonly mapped = new Map<string, Promise<Mapped>>();

  /** `capability` set to `assessment` reads through the guarded assessment path (see `loadAssessmentSnapshot`). */
  constructor(
    private readonly db: Db,
    private readonly capability?: string,
  ) {}

  async load(snapshotId: string): Promise<LoadedSnapshot> {
    // Assessment reads are fresh on every call and uncached: the approved DOB population is re-checked each time.
    if (this.capability === ASSESSMENT_CAPABILITY) return loadAssessmentSnapshot(this.db, snapshotId);
    const validated: ValidatedSnapshot = await loadValidatedSnapshot(this.db, snapshotId);
    let entry = this.mapped.get(snapshotId);
    if (entry === undefined) {
      entry = this.mapSnapshot(validated);
      this.mapped.set(snapshotId, entry);
      // A failed load must not stick around: the next call should retry and report the real error.
      entry.catch(() => this.mapped.delete(snapshotId));
    }
    return { ...validated, ...(await entry) };
  }

  private async mapSnapshot(validated: ValidatedSnapshot): Promise<Mapped> {
    const dataProvenance = dataProvenanceFor(validated.source);
    const inputs = await loadSnapshotInputs(this.db, validated.snapshot, validated.seasonCode, dataProvenance);
    return { inputs, mapped: mapSnapshotToPlayerRecords(inputs, dataProvenance), dataProvenance };
  }
}
