import { createDb, createUser, findUserByAuthSubject, runMigrations } from '@wonderscout/db';
import { getRunForPrincipal } from '../queries.js';
import { runScouting } from '../service.js';
import { buildSyntheticSnapshot } from '../synthetic/snapshot-builder.js';

/**
 * Synthetic demo: builds one reproducible synthetic snapshot, runs the scouting service over it, and prints the
 * ranked result read back through the read interface. Every player is invented. The database must be dedicated:
 * its name must end with `_demo` or `_test`, and it must be configured explicitly through DEMO_DATABASE_URL.
 * The demo never falls back to DATABASE_URL, so it cannot write into a development database by accident.
 */

const SEASON = '2025-26';
const DEMO_AUTH_SUBJECT = 'demo-analyst';
const DEMO_IDEMPOTENCY_KEY = 'demo-advanced-playmaker-2025-26';

async function main(): Promise<void> {
  const url = process.env['DEMO_DATABASE_URL'];
  if (!url) {
    throw new Error('DEMO_DATABASE_URL is not set. Point it at a dedicated database whose name ends with _demo or _test.');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/_(demo|test)$/.test(dbName)) {
    throw new Error(`refusing to run the demo against "${dbName}": name must end with _demo or _test`);
  }

  await runMigrations(url);
  const handle = createDb(url, { max: 2 });
  try {
    const user =
      (await findUserByAuthSubject(handle.db, DEMO_AUTH_SUBJECT)) ??
      (await createUser(handle.db, { authSubject: DEMO_AUTH_SUBJECT, displayName: 'Demo analyst' }));
    const ctx = { userId: user.id };

    const built = await buildSyntheticSnapshot(handle.db, {
      label: 'demo',
      season: SEASON,
      playersPerPosition: 40,
      seed: 7,
      unobservedAssistsIndex: 3,
    });

    const persisted = await runScouting(handle.db, ctx, {
      snapshotId: built.snapshot.id,
      season: SEASON,
      roleId: 'advanced-playmaker',
      evaluationDate: '2026-06-30',
      ageMin: 16,
      ageMax: 25,
      limit: 5,
      idempotencyKey: DEMO_IDEMPOTENCY_KEY,
    });

    const detail = await getRunForPrincipal(handle.db, ctx, persisted.runId);
    console.log(`snapshot ${built.snapshot.id} (synthetic, season ${SEASON})`);
    console.log(`run ${detail.run.runId} outcome=${String(detail.run.scoutingOutcome)} created=${persisted.created}`);
    console.log('rank  fitScore  position  playerId');
    for (const candidate of detail.candidates) {
      const position = (candidate.coverage as { position?: string }).position ?? '-';
      console.log(
        `${String(candidate.rank).padEnd(5)} ${(candidate.fitScore ?? 0).toFixed(2).padStart(8)}  ${position.padEnd(8)}  ${candidate.playerId}`,
      );
    }
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
