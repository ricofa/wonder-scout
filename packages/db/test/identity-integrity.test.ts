import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, openDb, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import { ensureUserForAuthSubject, findUserByAuthSubject, findUserById } from '../src/repositories/index.js';
import { users } from '../src/schema/index.js';

describe('identity integrity', () => {
  let handle: DbHandle;

  beforeAll(() => {
    handle = openDb(testDatabaseUrl());
  });

  afterAll(async () => {
    await handle.close();
  });

  it('concurrent first sign-ins for one auth subject create exactly one user with one uuid', async () => {
    const authSubject = `auth-${randomUUID()}`;
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        ensureUserForAuthSubject(handle.db, { authSubject, displayName: `Racer ${i}` }),
      ),
    );

    const ids = new Set(results.map((user) => user.id));
    expect(ids.size).toBe(1);

    const rows = await handle.db.select().from(users).where(eq(users.authSubject, authSubject));
    expect(rows).toHaveLength(1);
  });

  it('a later call returns the same uuid and keeps the first display name', async () => {
    const authSubject = `auth-${randomUUID()}`;
    const first = await ensureUserForAuthSubject(handle.db, { authSubject, displayName: 'First Name' });
    const again = await ensureUserForAuthSubject(handle.db, { authSubject, displayName: 'Changed Name' });

    expect(again.id).toBe(first.id);
    expect(again.displayName).toBe('First Name');
    expect((await findUserById(handle.db, first.id))?.authSubject).toBe(authSubject);
  });

  it('distinct auth subjects always get distinct users', async () => {
    const [a, b] = await Promise.all([
      ensureUserForAuthSubject(handle.db, { authSubject: `auth-${randomUUID()}`, displayName: 'A' }),
      ensureUserForAuthSubject(handle.db, { authSubject: `auth-${randomUUID()}`, displayName: 'B' }),
    ]);
    expect(a.id).not.toBe(b.id);
  });

  it('the database rejects a second user row for the same auth subject', async () => {
    const authSubject = `auth-${randomUUID()}`;
    await ensureUserForAuthSubject(handle.db, { authSubject, displayName: 'Only' });

    const error = await errorOf(() =>
      handle.db.insert(users).values({ authSubject, displayName: 'Duplicate' }),
    );
    expect(error).toBeDefined();
    expect(await findUserByAuthSubject(handle.db, authSubject)).toBeDefined();
  });
});
