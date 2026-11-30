import { fileURLToPath } from 'node:url';
import { createDb, databaseUrlFromEnv } from '../client.js';
import { seedSynthetic } from '../seed/index.js';

export async function runSeed(connectionString: string) {
  const handle = createDb(connectionString, { max: 2 });
  try {
    return await seedSynthetic(handle.db);
  } finally {
    await handle.close();
  }
}

const isEntrypoint = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntrypoint) {
  runSeed(databaseUrlFromEnv())
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
