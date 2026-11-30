import { defineConfig } from 'drizzle-kit';

// Schema generation only. Migrations are applied by src/scripts/migrate.ts, not by drizzle-kit migrate,
// so the same code path runs locally and in CI. DATABASE_URL is not needed to generate SQL.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
