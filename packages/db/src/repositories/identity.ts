import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../client.js';
import { dataSources, playerExternalIds, players, seasons, teams, users } from '../schema/index.js';
import { one } from './util.js';

export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type Season = typeof seasons.$inferSelect;
export type DataSource = typeof dataSources.$inferSelect;
export type User = typeof users.$inferSelect;
export type Team = typeof teams.$inferSelect;
export type PlayerExternalId = typeof playerExternalIds.$inferSelect;

export async function createUser(db: Db, input: { authSubject: string; displayName: string }): Promise<User> {
  return one(await db.insert(users).values(input).returning(), 'createUser');
}

export async function findUserByAuthSubject(db: Db, authSubject: string): Promise<User | undefined> {
  const [row] = await db.select().from(users).where(eq(users.authSubject, authSubject)).limit(1);
  return row;
}

/** Seasons are keyed by code (for example '2025-26'). Re-running with the same code updates the same row. */
export async function upsertSeason(
  db: Db,
  input: { code: string; competition?: string; startDate: string; endDate?: string | null },
): Promise<Season> {
  const competition = input.competition ?? 'Premier League';
  return one(
    await db
      .insert(seasons)
      .values({
        code: input.code,
        competition,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
      })
      .onConflictDoUpdate({
        target: seasons.code,
        set: { competition, startDate: input.startDate },
      })
      .returning(),
    'upsertSeason',
  );
}

export async function upsertTeam(db: Db, canonicalName: string): Promise<Team> {
  return one(
    await db
      .insert(teams)
      .values({ canonicalName })
      .onConflictDoUpdate({ target: teams.canonicalName, set: { canonicalName } })
      .returning(),
    'upsertTeam',
  );
}

export async function upsertDataSource(db: Db, input: typeof dataSources.$inferInsert): Promise<DataSource> {
  return one(
    await db
      .insert(dataSources)
      .values(input)
      .onConflictDoUpdate({
        target: dataSources.name,
        set: {
          uri: input.uri,
          rightsStatus: input.rightsStatus,
          attribution: input.attribution ?? null,
          owner: input.owner ?? null,
          checkedAt: input.checkedAt ?? null,
        },
      })
      .returning(),
    'upsertDataSource',
  );
}

export async function createPlayer(db: Db, input: Pick<NewPlayer, 'displayName'>): Promise<Player> {
  return one(await db.insert(players).values({ displayName: input.displayName }).returning(), 'createPlayer');
}

export async function findPlayerById(db: Db, id: string): Promise<Player | undefined> {
  const [row] = await db.select().from(players).where(eq(players.id, id)).limit(1);
  return row;
}

/**
 * Stores a DOB only as verified, with the reviewed evidence reference. The DB constraint also enforces this;
 * the check here gives a readable error before it reaches the database.
 */
export async function verifyPlayerDob(
  db: Db,
  input: { playerId: string; birthDate: string; dobSourceRef: string },
): Promise<Player> {
  if (!input.dobSourceRef.trim()) {
    throw new Error('verifyPlayerDob requires a non-empty dobSourceRef (reviewed evidence)');
  }
  const rows = await db
    .update(players)
    .set({
      birthDate: input.birthDate,
      dobVerificationStatus: 'verified',
      dobSourceRef: input.dobSourceRef,
      updatedAt: new Date(),
    })
    .where(eq(players.id, input.playerId))
    .returning();
  return one(rows, `player ${input.playerId}`);
}

/** Marks a DOB as not usable. Clears any birth date so no age can be derived from it. */
export async function markPlayerDobUnverified(
  db: Db,
  input: { playerId: string; status: 'unverified_source_value' | 'missing' | 'invalid' },
): Promise<Player> {
  const rows = await db
    .update(players)
    .set({ birthDate: null, dobVerificationStatus: input.status, dobSourceRef: null, updatedAt: new Date() })
    .where(eq(players.id, input.playerId))
    .returning();
  return one(rows, `player ${input.playerId}`);
}

/**
 * Links a source-specific key to a canonical player for one season. Only resolved matches are accepted;
 * unmatched or conflicting identities must be held out, never joined (TDD §3.4).
 */
export async function linkExternalId(
  db: Db,
  input: {
    playerId: string;
    seasonId: string;
    sourceNamespace: string;
    externalId: string;
    matchStatus: 'unique_match' | 'reviewed_match';
  },
): Promise<PlayerExternalId> {
  return one(await db.insert(playerExternalIds).values(input).returning(), 'linkExternalId');
}

export async function findPlayerByExternalId(
  db: Db,
  input: { sourceNamespace: string; externalId: string; seasonId: string },
): Promise<Player | undefined> {
  const [row] = await db
    .select({ player: players })
    .from(playerExternalIds)
    .innerJoin(players, eq(players.id, playerExternalIds.playerId))
    .where(
      and(
        eq(playerExternalIds.sourceNamespace, input.sourceNamespace),
        eq(playerExternalIds.externalId, input.externalId),
        eq(playerExternalIds.seasonId, input.seasonId),
      ),
    )
    .limit(1);
  return row?.player;
}

export async function findSeasonById(db: Db, id: string): Promise<Season | undefined> {
  const [row] = await db.select().from(seasons).where(eq(seasons.id, id)).limit(1);
  return row;
}

export async function findSeasonByCode(db: Db, code: string): Promise<Season | undefined> {
  const [row] = await db.select().from(seasons).where(eq(seasons.code, code)).limit(1);
  return row;
}

export async function findDataSourceById(db: Db, id: string): Promise<DataSource | undefined> {
  const [row] = await db.select().from(dataSources).where(eq(dataSources.id, id)).limit(1);
  return row;
}

/** Players by id, in one query. Missing ids are simply absent from the result. */
/** Team records for the given ids. Read-only; unknown ids are simply absent from the result. */
export async function listTeamsByIds(db: Db, ids: readonly string[]): Promise<Team[]> {
  if (ids.length === 0) return [];
  return db.select().from(teams).where(inArray(teams.id, [...ids]));
}

export async function listPlayersByIds(db: Db, ids: readonly string[]): Promise<Player[]> {
  if (ids.length === 0) return [];
  return db.select().from(players).where(inArray(players.id, [...ids]));
}

export async function findUserById(db: Db, id: string): Promise<User | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

/**
 * Returns the domain user for an authenticated account, creating it on first sign-in. The insert is idempotent on
 * `auth_subject`, so concurrent first requests converge on one row and one uuid.
 */
export async function ensureUserForAuthSubject(db: Db, input: { authSubject: string; displayName: string }): Promise<User> {
  const inserted = await db
    .insert(users)
    .values(input)
    .onConflictDoNothing({ target: users.authSubject })
    .returning();
  if (inserted[0]) return inserted[0];
  return one(
    await db.select().from(users).where(eq(users.authSubject, input.authSubject)).limit(1),
    'ensureUserForAuthSubject',
  );
}
