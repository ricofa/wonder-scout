import { z } from 'zod';

/**
 * Browser-safe scouting request contract. The API, the workflow and the Discover form all validate with this one
 * schema, so the rules cannot drift between the browser and the server. The acting user is never part of it.
 */

export const AGE_MIN_BOUND = 16;
export const AGE_MAX_BOUND = 25;
/** Filter defaults only. They are not a strict U23 eligibility rule. */
export const AGE_DEFAULT_MIN = 18;
export const AGE_DEFAULT_MAX = 23;
export const CANDIDATE_LIMITS = [3, 4, 5] as const;
export const BRIEF_MIN_LENGTH = 10;
export const BRIEF_MAX_LENGTH = 300;

export const AGE_RANGE_ERROR = 'The minimum age cannot be above the maximum.';

/** Inbound request. Validated before any database or model work. Unknown fields are rejected. */
export const ScoutingRequestSchema = z
  .strictObject({
    snapshotId: z.uuid(),
    season: z.string().min(1).max(16),
    roleId: z.string().min(1).max(64),
    evaluationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'evaluationDate must be YYYY-MM-DD'),
    ageMin: z.int().min(AGE_MIN_BOUND).max(AGE_MAX_BOUND),
    ageMax: z.int().min(AGE_MIN_BOUND).max(AGE_MAX_BOUND),
    minMinutes: z.int().nonnegative().max(10_000).optional(),
    limit: z.union([z.literal(3), z.literal(4), z.literal(5)]),
    brief: z.string().trim().min(BRIEF_MIN_LENGTH).max(BRIEF_MAX_LENGTH),
    idempotencyKey: z.string().trim().min(1).max(100),
  })
  .refine((r) => r.ageMin <= r.ageMax, { message: AGE_RANGE_ERROR, path: ['ageMin'] });

export type ScoutingRequest = z.infer<typeof ScoutingRequestSchema>;
