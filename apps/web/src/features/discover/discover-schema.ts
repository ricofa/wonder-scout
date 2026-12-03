import {
  AGE_DEFAULT_MAX,
  AGE_DEFAULT_MIN,
  AGE_MAX_BOUND,
  AGE_MIN_BOUND,
  AGE_RANGE_ERROR,
  BRIEF_MAX_LENGTH,
  BRIEF_MIN_LENGTH,
  CANDIDATE_LIMITS,
  type ScoutingRequest,
} from '@wonderscout/shared';
import { z } from 'zod';

export { AGE_DEFAULT_MAX, AGE_DEFAULT_MIN, AGE_MAX_BOUND, AGE_MIN_BOUND, AGE_RANGE_ERROR as AGE_RANGE_MESSAGE };

const age = z
  .number({ error: 'Enter an age.' })
  .int('Use whole years.')
  .min(AGE_MIN_BOUND, `Use ${AGE_MIN_BOUND} or older.`)
  .max(AGE_MAX_BOUND, `Use ${AGE_MAX_BOUND} or younger.`);

/**
 * Discover form rules. Season and role are checked against the catalog separately, since eligibility is a server
 * decision. The age order is checked here as well as in the shared request schema, so the message appears immediately.
 */
export const discoverFormSchema = z
  .object({
    season: z.string().min(1, 'Choose a season.'),
    roleId: z.string().min(1, 'Choose a role.'),
    ageMin: age,
    ageMax: age,
    limit: z.number({ error: 'Choose how many candidates to return.' }).refine(
      (value) => (CANDIDATE_LIMITS as readonly number[]).includes(value),
      'Choose 3, 4 or 5 candidates.',
    ),
    brief: z
      .string()
      .trim()
      .min(BRIEF_MIN_LENGTH, `Write at least ${BRIEF_MIN_LENGTH} characters about the player you want.`)
      .max(BRIEF_MAX_LENGTH, `Keep the brief to ${BRIEF_MAX_LENGTH} characters or fewer.`),
  })
  .refine((values) => values.ageMin <= values.ageMax, { message: AGE_RANGE_ERROR, path: ['ageMax'] });

export type DiscoverFormValues = z.infer<typeof discoverFormSchema>;

export const DEFAULT_DISCOVER_VALUES = {
  season: '',
  roleId: '',
  ageMin: AGE_DEFAULT_MIN,
  ageMax: AGE_DEFAULT_MAX,
  limit: CANDIDATE_LIMITS[0],
  brief: '',
} satisfies DiscoverFormValues;

/**
 * Builds the request from the validated form. The snapshot and its data-as-of date come from the catalog, so the browser
 * never chooses an evaluation date. The idempotency key is supplied by the caller, once per submit intent.
 */
export function buildScoutingRequest(
  values: DiscoverFormValues,
  snapshot: { snapshotId: string; dataAsOf: string },
  idempotencyKey: string,
): ScoutingRequest {
  return {
    snapshotId: snapshot.snapshotId,
    season: values.season,
    roleId: values.roleId,
    evaluationDate: snapshot.dataAsOf,
    ageMin: values.ageMin,
    ageMax: values.ageMax,
    limit: values.limit as 3 | 4 | 5,
    brief: values.brief.trim(),
    idempotencyKey,
  };
}
