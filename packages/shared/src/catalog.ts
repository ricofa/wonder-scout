import { z } from 'zod';
import { AGE_DEFAULT_MAX, AGE_DEFAULT_MIN, AGE_MAX_BOUND, AGE_MIN_BOUND, BRIEF_MAX_LENGTH, BRIEF_MIN_LENGTH, CANDIDATE_LIMITS } from './scouting-request.js';

/**
 * Catalog response: what a user may choose on Discover. Every entry is derived on the server from role definitions,
 * snapshot resolution and coverage checks. The browser never invents a season, role or availability.
 */

export const AVAILABILITY_REASON_CODES = [
  'available',
  'role_disabled',
  'season_not_supported',
  'no_active_snapshot',
  'insufficient_coverage',
  'not_validated_for_real_data',
] as const;
export type AvailabilityReasonCode = (typeof AVAILABILITY_REASON_CODES)[number];

const SnapshotRef = z.strictObject({
  snapshotId: z.uuid(),
  dataAsOf: z.iso.date(),
  provenance: z.literal('synthetic'),
});

export const SeasonCatalogSchema = z.strictObject({
  code: z.string(),
  label: z.string(),
  /** The active synthetic snapshot a run would use. Null when none is active: Discover then shows no run option. */
  snapshot: SnapshotRef.nullable(),
});

export const RoleAvailabilitySchema = z.strictObject({
  season: z.string(),
  available: z.boolean(),
  reasonCode: z.enum(AVAILABILITY_REASON_CODES),
  /** Human-readable explanation. Names the season or role only; never a score, a player or a secret. */
  reason: z.string(),
});

export const RoleCatalogSchema = z.strictObject({
  id: z.string(),
  version: z.string(),
  label: z.string(),
  status: z.enum(['provisional', 'disabled']),
  allowedPositions: z.array(z.string()),
  minimumMinutes: z.int().nonnegative(),
  minimumPeerCount: z.int().nonnegative(),
  metrics: z.array(
    z.strictObject({
      key: z.string(),
      label: z.string(),
      direction: z.enum(['higher', 'lower']),
      weight: z.number(),
    }),
  ),
  availability: z.array(RoleAvailabilitySchema),
});

export const CatalogResponseSchema = z.strictObject({
  ageBounds: z.strictObject({
    min: z.literal(AGE_MIN_BOUND),
    max: z.literal(AGE_MAX_BOUND),
    defaultMin: z.literal(AGE_DEFAULT_MIN),
    defaultMax: z.literal(AGE_DEFAULT_MAX),
  }),
  candidateLimits: z.array(z.union([z.literal(CANDIDATE_LIMITS[0]), z.literal(CANDIDATE_LIMITS[1]), z.literal(CANDIDATE_LIMITS[2])])),
  briefBounds: z.strictObject({ min: z.literal(BRIEF_MIN_LENGTH), max: z.literal(BRIEF_MAX_LENGTH) }),
  seasons: z.array(SeasonCatalogSchema),
  positions: z.array(z.strictObject({ code: z.string(), roleIds: z.array(z.string()) })),
  roles: z.array(RoleCatalogSchema),
});
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;
export type RoleCatalog = z.infer<typeof RoleCatalogSchema>;
export type SeasonCatalog = z.infer<typeof SeasonCatalogSchema>;
