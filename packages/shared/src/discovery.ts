import { z } from 'zod';
import { BRIEF_MAX_LENGTH, BRIEF_MIN_LENGTH } from './scouting-request.js';

/**
 * Position-first discovery contract (Prompt 23I). Players are selected by nine position families. Family membership
 * uses the exact source label, so DMC, DML and DMR are all DMF. Tactical scoring is not needed to discover a player.
 */

export const NINE_POSITION_FAMILIES = ['GK', 'CB', 'FB', 'DMF', 'CMF', 'AMF', 'RWF', 'LWF', 'FW'] as const;
export type NinePositionFamily = (typeof NINE_POSITION_FAMILIES)[number];

/** Exact source labels belonging to each family. Must stay the inverse of the db mapping in positions.ts. */
export const FAMILY_EXACT_LABELS: Readonly<Record<NinePositionFamily, readonly string[]>> = {
  GK: ['GK'],
  CB: ['DC'],
  FB: ['DL', 'DR'],
  DMF: ['DMC', 'DMR', 'DML'],
  CMF: ['MC'],
  AMF: ['AMC'],
  RWF: ['AMR', 'MR', 'FWR'],
  LWF: ['AML', 'ML', 'FWL'],
  FW: ['FW'],
};

export function exactLabelsFor(families: readonly NinePositionFamily[]): string[] {
  return families.flatMap((family) => [...FAMILY_EXACT_LABELS[family]]);
}

/** Minimum-minutes presets. 900 is the default and matches the scoring floor. */
export const MINUTES_PRESETS = [450, 900, 1350] as const;
export const DEFAULT_DISCOVERY_MINUTES = 900;
export const CUSTOM_MINUTES_MAX = 10_000;

export const MinutesSchema = z.union([
  z.literal(450),
  z.literal(900),
  z.literal(1350),
  z.strictObject({ custom: z.int().min(0).max(CUSTOM_MINUTES_MAX) }),
]);
export type MinutesSetting = z.infer<typeof MinutesSchema>;

export function resolveMinutes(setting: MinutesSetting | undefined): number {
  if (setting === undefined) return DEFAULT_DISCOVERY_MINUTES;
  return typeof setting === 'number' ? setting : setting.custom;
}

export const DiscoveryRequestSchema = z
  .strictObject({
    snapshotId: z.uuid(),
    season: z.string().min(1).max(16),
    families: z.array(z.enum(NINE_POSITION_FAMILIES)).min(1).max(NINE_POSITION_FAMILIES.length),
    evaluationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'evaluationDate must be YYYY-MM-DD'),
    ageMin: z.int().min(16).max(25),
    ageMax: z.int().min(16).max(25),
    minutes: MinutesSchema.optional(),
  })
  .refine((r) => r.ageMin <= r.ageMax, { message: 'The minimum age cannot be above the maximum.', path: ['ageMin'] })
  .refine((r) => new Set(r.families).size === r.families.length, { message: 'families must be unique', path: ['families'] });

export type DiscoveryRequest = z.infer<typeof DiscoveryRequestSchema>;

/**
 * Discovery-based AI assessment request (Prompt 24C). The discovery selection plus the user's brief. The brief is user
 * text: it is only a query term and a prompt field, never a filter or a score.
 */
export const DiscoveryAssessmentRequestSchema = z.strictObject({
  discovery: DiscoveryRequestSchema,
  brief: z.string().trim().min(BRIEF_MIN_LENGTH).max(BRIEF_MAX_LENGTH),
});

export type DiscoveryAssessmentRequest = z.infer<typeof DiscoveryAssessmentRequestSchema>;

/** Response contract of POST /api/scouting/discovery. Read-only: nothing is persisted. */
export const DiscoveryResultSchema = z.strictObject({
  snapshotId: z.uuid(),
  season: z.string(),
  minimumMinutes: z.int().min(0),
  dataProvenance: z.enum(['synthetic-fixture', 'provider-data']),
  candidates: z.array(
    z.strictObject({ playerId: z.string(), position: z.string(), minutes: z.number(), age: z.int() }),
  ),
  exclusions: z.array(z.strictObject({ playerId: z.string(), code: z.string() })),
  abstentions: z.array(
    z.strictObject({
      playerId: z.string(),
      outcome: z.literal('insufficient_evidence'),
      code: z.string(),
      metricKey: z.string().nullable(),
      detail: z.string(),
    }),
  ),
});
export type DiscoveryResult = z.infer<typeof DiscoveryResultSchema>;
