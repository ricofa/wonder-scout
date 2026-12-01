import { z } from 'zod';

/**
 * Contracts for the scouting workflow. Engine metric keys are the single key space: the MCP tools return readings
 * under the same keys, so an Agent claim can be checked against a tool result without translation.
 */

export const METRIC_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** Inbound request. Validated before any database or model work. Unknown fields are rejected. */
export const WorkflowRequestSchema = z
  .strictObject({
    snapshotId: z.uuid(),
    season: z.string().min(1).max(16),
    roleId: z.string().min(1).max(64),
    evaluationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'evaluationDate must be YYYY-MM-DD'),
    ageMin: z.int().min(16).max(25),
    ageMax: z.int().min(16).max(25),
    minMinutes: z.int().nonnegative().max(10_000).optional(),
    limit: z.union([z.literal(3), z.literal(4), z.literal(5)]),
    brief: z.string().trim().min(10).max(300),
    idempotencyKey: z.string().trim().min(1).max(100),
  })
  .refine((r) => r.ageMin <= r.ageMax, { message: 'ageMin must be <= ageMax', path: ['ageMin'] });

export type WorkflowRequest = z.infer<typeof WorkflowRequestSchema>;

/** One numerical claim. `value` must equal the MCP reading for `metricKey`; the validator enforces that. */
export const AgentClaimSchema = z.strictObject({
  metricKey: z.string().regex(METRIC_KEY_PATTERN, 'metric keys are lowercase snake_case'),
  value: z.number().finite(),
});

/** The text of a candidate. Digits are refused so that every number comes from a claim, never from prose. */
const NoDigits = (label: string) =>
  z.string().trim().min(1).max(400).refine((s) => !/\d/.test(s), { message: `${label} must not contain digits; put numbers in claims` });

export const AgentCandidateSchema = z.strictObject({
  playerId: z.uuid(),
  summary: NoDigits('summary'),
  claims: z.array(AgentClaimSchema).min(1).max(12),
});

/**
 * The Agent's output contract. It cannot choose the ranking or the fit score; those come from the engine. It can
 * only say which engine candidates it could support and in what words, with numbers copied from tool results.
 */
/** A methodology citation: the chunk id of a passage the run retrieved. Statistical evidence is never cited here. */
export const METHODOLOGY_REF_PATTERN = /^[0-9a-f]{64}$/;

export const AgentAssessmentSchema = z
  .strictObject({
    verdict: z.enum(['candidates_found', 'insufficient_evidence']),
    candidates: z.array(AgentCandidateSchema).max(5),
    limitations: z.array(NoDigits('limitation')).min(1).max(10),
    /** Methodology chunk ids the Agent relied on. Validated against this run's retrieved passages. */
    methodologyRefs: z.array(z.string().regex(METHODOLOGY_REF_PATTERN, 'methodology refs are chunk ids')).max(10),
  })
  .superRefine((a, ctx) => {
    if (a.verdict === 'candidates_found' && a.candidates.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'candidates_found needs at least one candidate' });
    }
    if (new Set(a.methodologyRefs).size !== a.methodologyRefs.length) {
      ctx.addIssue({ code: 'custom', path: ['methodologyRefs'], message: 'a methodology ref may appear only once' });
    }
    if (a.verdict === 'insufficient_evidence' && a.candidates.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'insufficient_evidence must have no candidates' });
    }
    const ids = a.candidates.map((c) => c.playerId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'a player may appear only once' });
    }
    a.candidates.forEach((c, i) => {
      const keys = c.claims.map((claim) => claim.metricKey);
      if (new Set(keys).size !== keys.length) {
        ctx.addIssue({ code: 'custom', path: ['candidates', i, 'claims'], message: 'a metric may be claimed once per player' });
      }
    });
  });

export type AgentAssessment = z.infer<typeof AgentAssessmentSchema>;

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
] as const;

export type AbstentionCode = (typeof ABSTENTION_CODES)[number];

export const AbstentionReasonSchema = z.strictObject({
  code: z.enum(ABSTENTION_CODES),
  message: z.string().max(300),
});
export type AbstentionReason = z.infer<typeof AbstentionReasonSchema>;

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
});
export type VerifiedAssessment = z.infer<typeof VerifiedAssessmentSchema>;
