import { eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import { dataSnapshots, dataSources, metricDefinitions, playerExternalIds, players, seasons } from '../schema/index.js';
import { addPlayerSeasonStats, addSourceRecords, createSnapshotIdempotent, recordObservation, type DataSnapshot } from '../repositories/index.js';
import { canonical, digest, manifestChecksum, requireSourcePermission, type PreparedImport, type SourcePermission } from './contracts.js';

const IMPORT_VERSION = 'real-data-staging@1';
const SOURCE_URL = { fpl: 'https://github.com/vaastav/Fantasy-Premier-League', openplay: 'https://github.com/nlbair/openplay' } as const;

/** Source-season identities are intentionally unjoined until B2/B3 review. Never overwrite a historical player/DOB. */
function playerId(source: string, season: string, externalId: string): string {
  const hex = digest(canonical([IMPORT_VERSION, source, season, externalId]));
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
function group(position: string | null): 'GK' | 'DEF' | 'MID' | 'FWD' | null {
  if (position === null) return null;
  if (['GK', 'DEF', 'MID', 'FWD'].includes(position)) return position as 'GK' | 'DEF' | 'MID' | 'FWD';
  if (['DC', 'DL', 'DR', 'DMC', 'DMR', 'DML'].includes(position)) return 'DEF';
  if (['MC', 'MR', 'ML', 'AMC', 'AMR', 'AML'].includes(position)) return 'MID';
  if (['FW', 'FWL', 'FWR'].includes(position)) return 'FWD';
  return null;
}

/** @internal Trusted decoded inputs only: supported operators must decode verified source buffers first.
 * Permission allows staging storage only. There is deliberately no validate/activate or scoring option.
 */
export async function ingestPreparedSnapshot(
  db: Db, prepared: PreparedImport, permission: SourcePermission | undefined,
): Promise<{ snapshot: DataSnapshot; created: boolean }> {
  // Caller mutations during awaits must not change the facts bound to the recorded content hash.
  prepared = structuredClone(prepared);
  permission = permission === undefined ? undefined : structuredClone(permission);
  const { manifest, contentChecksum, ...rest } = prepared;
  requireSourcePermission(manifest, permission);
  if (digest(canonical({ manifest, ...rest })) !== contentChecksum) throw new Error('prepared import checksum mismatch');
  const checksum = manifestChecksum(manifest);
  return db.transaction(async (tx) => {
    // Serialize same-source imports before metadata creation. The unique snapshot key remains a second guard.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ingestion:${manifest.source}`}, 0))`);
    const sourceName = `staging:${manifest.source}:${manifest.version}`;
    const source = (await tx.insert(dataSources).values({
      name: sourceName, uri: SOURCE_URL[manifest.source], rightsStatus: 'permitted',
      attribution: manifest.source === 'fpl' ? 'FPL Historical Dataset — Vaastav Anand; underlying data rights remain with their owners' : 'openplay — Noah Bair; underlying provider rights require separate clearance',
      checkedAt: new Date(`${permission.reviewedAt}T00:00:00Z`),
      owner: `Permission review: ${permission.evidenceRef}`,
    }).onConflictDoNothing().returning())[0] ?? (await tx.select().from(dataSources).where(eq(dataSources.name, sourceName)))[0];
    if (!source || source.uri !== SOURCE_URL[manifest.source] || source.rightsStatus !== 'permitted') throw new Error('source metadata conflicts with permission-reviewed source');
    const season = (await tx.insert(seasons).values({
      code: manifest.season, startDate: `${manifest.season.slice(0, 4)}-08-01`,
    }).onConflictDoNothing().returning())[0] ?? (await tx.select().from(seasons).where(eq(seasons.code, manifest.season)))[0];
    if (!season || season.competition !== 'Premier League') throw new Error('season metadata conflicts with Premier League');
    const result = await createSnapshotIdempotent(tx, {
      sourceId: source.id, seasonId: season.id, sourceChecksum: checksum,
      importVersion: IMPORT_VERSION, dataAsOf: manifest.dataAsOf, coverageReportHash: contentChecksum,
    });
    if (!result.created) {
      if (result.snapshot.coverageReportHash !== contentChecksum) throw new Error('same source manifest produced different prepared content');
      return result;
    }
    const snapshotId = result.snapshot.id;
    // Bind this staging snapshot to its exact permission scope and pinned manifest, without storing raw files.
    await addSourceRecords(tx, [{
      snapshotId, sourceFile: 'ingestion-manifest', sourceRowKey: 'manifest', contentChecksum: checksum,
      referenceLocator: `${SOURCE_URL[manifest.source]}#${manifest.version}`,
      rawValue: canonical({ manifest, permission, mode: prepared.mode, identities: 'source-season isolated; B2/B3 unresolved', activation: 'blocked pending explicit Gate B approval' }),
    }]);
    const definitions = new Map<string, string>();
    for (const key of [...new Set(['minutes', ...prepared.players.flatMap((p) => Object.keys(p.metrics))])].sort()) {
      const formula = key === 'minutes' ? `${manifest.source} minutes only; never mixed across providers` : 'Source-delivered count; provider counting-rule acceptance pending Gate B';
      const aggregationPolicy = 'sum deduplicated match rows; null in a played row makes the season metric unobserved';
      const definition = (await tx.insert(metricDefinitions).values({
        sourceNamespace: manifest.source, metricKey: key, version: 1,
        unit: key === 'minutes' ? 'minutes' : 'count',
        formula, aggregationPolicy,
        sourceMapping: `${manifest.source}:${key}`,
      }).onConflictDoNothing().returning())[0] ?? (await tx.select().from(metricDefinitions).where(sql`${metricDefinitions.sourceNamespace}=${manifest.source} AND ${metricDefinitions.metricKey}=${key} AND ${metricDefinitions.version}=1`))[0];
      if (!definition) throw new Error('missing metric definition');
      if (definition.formula !== formula || definition.aggregationPolicy !== aggregationPolicy || definition.sourceMapping !== `${manifest.source}:${key}` || definition.unit !== (key === 'minutes' ? 'minutes' : 'count')) throw new Error('existing metric definition conflicts with ingestion contract');
      definitions.set(key, definition.id);
    }
    for (const p of prepared.players) {
      const id = playerId(manifest.source, manifest.season, p.externalId);
      await tx.insert(players).values({ id, displayName: p.displayName, dobVerificationStatus: p.dobStatus }).onConflictDoNothing();
      const identity = (await tx.select().from(playerExternalIds).where(sql`${playerExternalIds.sourceNamespace}=${manifest.source} AND ${playerExternalIds.externalId}=${p.externalId} AND ${playerExternalIds.seasonId}=${season.id}`))[0];
      if (identity && identity.playerId !== id) throw new Error('external identity already links a different canonical player; review required');
      if (!identity) await tx.insert(playerExternalIds).values({ playerId: id, seasonId: season.id, sourceNamespace: manifest.source, externalId: p.externalId, matchStatus: 'unreviewed_source_identity' });
      const records = await addSourceRecords(tx, p.rows.map((r) => ({ snapshotId, sourceFile: r.file, sourceRowKey: `${p.externalId}:${r.key}`, contentChecksum: r.checksum, referenceLocator: `${r.locator};manifest=${checksum}`, rawValue: null })));
      await addSourceRecords(tx, [{ snapshotId, sourceFile: 'source-identity-context', sourceRowKey: `context:${p.externalId}`, contentChecksum: digest(canonical({ birthDate: p.sourceBirthDate, position: p.position, teams: p.teams })), referenceLocator: `${manifest.source}:${p.externalId}:${manifest.season}`, rawValue: canonical({ sourceBirthDate: p.sourceBirthDate, dobStatus: p.dobStatus, position: p.position, sourceTeamIds: p.teams }) }]);
      // Only OpenPlay delivers exact labels; FPL positions are already coarse, so its exact position stays null.
      await addPlayerSeasonStats(tx, [{ playerId: id, seasonId: season.id, snapshotId, positionGroup: group(p.position), exactPosition: manifest.source === 'openplay' ? p.position : null, minutes: p.minutes }]);
      const matchRecords = records.filter((r) => r.sourceFile !== 'players_raw.csv');
      for (const [key, value] of Object.entries({ ...p.metrics, minutes: p.minutes })) {
        // Zero-minute roster players have identity evidence even when no gameweek row exists.
        const evidence = matchRecords.length > 0 ? matchRecords : records;
        await recordObservation(tx, {
          observation: { playerId: id, snapshotId, metricDefinitionId: definitions.get(key)!, value, nullReason: value === null ? 'required metric unobserved in at least one played source row' : null, calculationVersion: IMPORT_VERSION },
          sourceRecordIds: value === null ? [] : evidence.map((r) => r.id),
        });
      }
    }
    // Remain staging. Existing service + engine + catalog boundaries reject these source namespaces and provenance.
    return result;
  });
}
