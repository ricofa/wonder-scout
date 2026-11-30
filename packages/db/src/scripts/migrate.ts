import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, databaseUrlFromEnv } from '../client.js';

// dist/scripts/migrate.js and src/scripts/migrate.ts both sit two levels below the package root.
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export async function runMigrations(connectionString: string): Promise<void> {
  const handle = createDb(connectionString, { max: 1 });
  try {
    await migrate(handle.db, { migrationsFolder });
  } finally {
    await handle.close();
  }
}

// Executed directly via `pnpm --filter @wonderscout/db migrate`.
const isEntrypoint = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntrypoint) {
  runMigrations(databaseUrlFromEnv())
    .then(() => {
      console.log('migrations applied');
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
