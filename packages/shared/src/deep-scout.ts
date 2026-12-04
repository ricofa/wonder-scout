import { z } from 'zod';

/**
 * Optional, on-demand web research for one candidate. Results are separate from the deterministic run: they never change
 * the tactical fit score, the ranking, or the statistical evidence.
 */
export const DEEP_SCOUT_STATUSES = ['completed', 'insufficient_evidence', 'refused', 'unavailable', 'failed'] as const;
export const DEEP_SCOUT_REFUSALS = ['synthetic_player', 'gate_b_blocked', 'credit_limit'] as const;

export const DeepScoutSourceSchema = z.strictObject({
  id: z.string().regex(/^S[1-9][0-9]?$/),
  title: z.string().min(1).max(200),
  url: z.url().startsWith('https://'),
  publishedDate: z.string().nullable(),
});
export type DeepScoutSource = z.infer<typeof DeepScoutSourceSchema>;

export const DeepScoutObservationSchema = z.strictObject({
  text: z.string().min(1).max(600),
  /** Every observation cites at least one source in `sources`. Uncited text is never returned. */
  sourceIds: z.array(z.string()).min(1).max(5),
});
export type DeepScoutObservation = z.infer<typeof DeepScoutObservationSchema>;

export const DeepScoutResultSchema = z.strictObject({
  status: z.enum(DEEP_SCOUT_STATUSES),
  refusalReason: z.enum(DEEP_SCOUT_REFUSALS).nullable(),
  observations: z.array(DeepScoutObservationSchema),
  sources: z.array(DeepScoutSourceSchema),
  limitations: z.array(z.string().min(1)).min(1),
  searchCalls: z.int().nonnegative(),
  generatedAt: z.iso.datetime(),
});
export type DeepScoutResult = z.infer<typeof DeepScoutResultSchema>;
