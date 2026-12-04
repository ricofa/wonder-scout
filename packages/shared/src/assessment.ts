import { z } from 'zod';

/** A methodology citation: the chunk id of a passage the run retrieved. Statistical evidence is never cited here. */
export const METHODOLOGY_REF_PATTERN = /^[0-9a-f]{64}$/;

/** Verified assessment and abstention schemas, browser-safe. Shared by the API, the workflow and the web app. */

/** Reasons an assessment was not validated. Stable codes; messages name ids and metric keys only. */
export const ABSTENTION_CODES = [
  'role_not_supported',
  'insufficient_evidence',
  'missing_data',
  'candidate_not_in_run',
  'evidence_unverified',
  'evidence_mismatch',
  'tool_call_limit_exceeded',
  'agent_output_invalid',
  'missing_methodology',
  'methodology_missing',
  'methodology_unverified',
  'narrative_language',
  'narrative_incomplete',
  'comparative_unverified',
  'unsupported_claim',
  'numeric_unverified',
  'limitation_contradicts_evidence',
] as const;

export type AbstentionCode = (typeof ABSTENTION_CODES)[number];

export const AbstentionReasonSchema = z.strictObject({
  code: z.enum(ABSTENTION_CODES),
  message: z.string().max(300),
});
export type AbstentionReason = z.infer<typeof AbstentionReasonSchema>;

/**
 * A measured comparison across the whole shortlist, computed by the server from engine evidence. `basis` says which engine
 * value was compared: per-90 for counts, or the rate as delivered. Never written by the Agent.
 */
export const MeasuredComparisonSchema = z.strictObject({
  metricKey: z.string(),
  basis: z.enum(['per90', 'rate_passthrough']),
  candidateCount: z.number().int().min(2),
  highest: z.strictObject({ value: z.number(), playerIds: z.array(z.uuid()).min(1) }),
  lowest: z.strictObject({ value: z.number(), playerIds: z.array(z.uuid()).min(1) }),
});
export type MeasuredComparison = z.infer<typeof MeasuredComparisonSchema>;

/** What is stored for a validated assessment: engine facts plus the Agent's verified words and claims. */
export const VerifiedAssessmentSchema = z.strictObject({
  verdict: z.enum(['candidates_found', 'insufficient_evidence']),
  candidates: z.array(
    z.strictObject({
      playerId: z.uuid(),
      rank: z.int().min(1).max(5),
      fitScore: z.number().min(0).max(100).nullable(),
      summary: z.string(),
      claims: z.array(
        z.strictObject({
          metricKey: z.string(),
          value: z.number(),
          sourceRecordId: z.string(),
        }),
      ),
    }),
  ),
  limitations: z.array(z.string()),
  /** Methodology sources the Agent cited, copied from this run's retrieved passages (never from the Agent). */
  methodologyRefs: z.array(
    z.strictObject({
      chunkId: z.string().regex(METHODOLOGY_REF_PATTERN),
      documentId: z.string(),
      documentVersion: z.string(),
      heading: z.string(),
      sourceUrls: z.array(z.string()),
      usageRights: z.string(),
    }),
  ),
  /**
   * Comparative facts computed by the server from the engine evidence of the whole shortlist, per metric. Never written
   * by the Agent. `basis` says which engine value was compared: per-90 for counts, or the rate as delivered. Rows stored
   * before this field existed parse as an empty list.
   */
  comparisons: z.array(MeasuredComparisonSchema).default([]),
});
export type VerifiedAssessment = z.infer<typeof VerifiedAssessmentSchema>;
