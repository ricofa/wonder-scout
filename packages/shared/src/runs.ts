import { z } from 'zod';
import { AbstentionReasonSchema, MeasuredComparisonSchema } from './assessment.js';

/**
 * Run read contracts. Execution status, scouting outcome and assessment availability are separate fields on purpose:
 * a run can be `completed` with an `insufficient_evidence` outcome and no validated assessment.
 */

export const RUN_STATUSES = ['created', 'running', 'completed', 'failed'] as const;
export const SCOUTING_OUTCOMES = ['candidates_found', 'insufficient_evidence', 'role_not_supported'] as const;
export const ASSESSMENT_STATES = ['pending', 'running', 'stored'] as const;

export const RunCriteriaSchema = z.strictObject({
  ageMin: z.int(),
  ageMax: z.int(),
  minMinutes: z.int().nullable(),
  limit: z.int(),
  brief: z.string().nullable(),
});

export const RunSummarySchema = z.strictObject({
  runId: z.uuid(),
  snapshotId: z.uuid(),
  season: z.string().nullable(),
  criteria: RunCriteriaSchema.nullable(),
  roleId: z.string().nullable(),
  evaluationDate: z.string(),
  runStatus: z.enum(RUN_STATUSES),
  scoutingOutcome: z.enum(SCOUTING_OUTCOMES).nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunStatusSchema = z.strictObject({
  run: RunSummarySchema,
  assessmentState: z.enum(ASSESSMENT_STATES),
  /**
   * Measured comparisons from the engine evidence of the whole shortlist. Present whether or not the AI assessment was
   * validated, so a rejected narrative never hides a computed fact.
   */
  measuredComparisons: z.array(MeasuredComparisonSchema),
  assessment: z
    .strictObject({
      status: z.enum(['validated', 'abstained', 'failed']),
      modelId: z.string(),
      methodologyKbVersion: z.string().nullable(),
      toolCallCount: z.int().nonnegative(),
      assessment: z.unknown(),
      reasons: z.unknown(),
      createdAt: z.string(),
      /** True for a stored assessment written before comparisons were part of the stored shape. */
      legacy: z.boolean(),
      /** Reasons the current text rules would refuse the stored text. Empty when the text passes them. */
      currentRuleFindings: z.array(AbstentionReasonSchema),
    })
    .nullable(),
});
export type RunStatus = z.infer<typeof RunStatusSchema>;

/** One engine evidence row for a candidate. Measured values only; `value` never comes from the Agent. */
export const EvidenceRefSchema = z.looseObject({
  type: z.literal('player_stat'),
  playerId: z.uuid(),
  season: z.string(),
  position: z.string(),
  metricKey: z.string(),
  normalization: z.enum(['per90', 'rate_passthrough']),
  rawValue: z.number(),
  normalizedValue: z.number(),
  sourceRecordId: z.string(),
  minutesSourceRecordId: z.string(),
  minutesPlayed: z.number(),
  direction: z.enum(['higher', 'lower']),
  percentile: z.number(),
  peerCount: z.int(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

/** A ranked engine candidate as the run read model returns it. Missing fields are null, never zero. */
export const CandidateViewSchema = z.strictObject({
  rank: z.int().min(1),
  playerId: z.uuid(),
  displayName: z.string().nullable(),
  /** Team of the run's season and snapshot, from the stored stat row. Null when no row records a team. */
  teamName: z.string().nullable(),
  age: z.int().nullable(),
  position: z.string().nullable(),
  minutesPlayed: z.number().nullable(),
  fitScore: z.number().nullable(),
  evidence: z.array(EvidenceRefSchema),
  coverage: z.unknown(),
});
export type CandidateView = z.infer<typeof CandidateViewSchema>;

/**
 * One season-scoped row of a player's history. Rows are never pooled or trended here: each keeps its own season,
 * snapshot and minutes. `positionGroup` is the stored group, not a tactical position.
 */
export const HistoricalSeasonSchema = z.strictObject({
  seasonCode: z.string(),
  snapshotId: z.uuid(),
  teamName: z.string().nullable(),
  positionGroup: z.enum(['GK', 'DEF', 'MID', 'FWD']).nullable(),
  minutes: z.int().nonnegative(),
});
export type HistoricalSeason = z.infer<typeof HistoricalSeasonSchema>;

/** A candidate of one run, with the context the Dossier needs. The AI assessment is read from the run status. */
export const PlayerDossierSchema = z.strictObject({
  run: RunSummarySchema,
  candidate: CandidateViewSchema,
  historicalSeasons: z.array(HistoricalSeasonSchema),
});
export type PlayerDossier = z.infer<typeof PlayerDossierSchema>;

/** What `POST /api/scouting/runs` returns: accepted while the run is still being created, otherwise the outcome. */
export const SubmitRunResponseSchema = z.strictObject({
  runId: z.uuid(),
  status: z.enum(['accepted', 'validated', 'abstained', 'in_progress']),
  replayed: z.boolean().optional(),
  engineOutcome: z.enum(SCOUTING_OUTCOMES).nullable().optional(),
  statusUrl: z.string(),
});
export type SubmitRunResponse = z.infer<typeof SubmitRunResponseSchema>;
