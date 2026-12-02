import { z } from 'zod';

export const AGE_RANGE_MESSAGE = 'The minimum age cannot be above the maximum.';

/** Age filter bounds from the Design System: adjustable 16-25. The default 18-23 is a filter default, not a strict U23 rule. */
export const AGE_MIN_BOUND = 16;
export const AGE_MAX_BOUND = 25;
export const AGE_DEFAULT_MIN = 18;
export const AGE_DEFAULT_MAX = 23;

export const SEASONS = [
  { value: '2025-26', label: '2025/26' },
  { value: '2026-27', label: '2026/27' },
] as const;

export const POSITION_GROUPS = ['GK', 'DEF', 'MID', 'FWD'] as const;

const age = z.number({ error: 'Enter an age.' }).int('Use whole years.').min(AGE_MIN_BOUND, `Use ${AGE_MIN_BOUND} or older.`).max(AGE_MAX_BOUND, `Use ${AGE_MAX_BOUND} or younger.`);

export const discoverSchema = z
  .object({
    season: z.enum(SEASONS.map((s) => s.value) as [string, ...string[]]),
    ageMin: age,
    ageMax: age,
    position: z.enum(POSITION_GROUPS).optional(),
  })
  .refine((v) => v.ageMin <= v.ageMax, { message: AGE_RANGE_MESSAGE, path: ['ageMax'] });

export type DiscoverValues = z.infer<typeof discoverSchema>;
