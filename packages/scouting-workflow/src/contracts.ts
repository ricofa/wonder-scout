import { z } from 'zod';
import { METHODOLOGY_REF_PATTERN } from '@wonderscout/shared';

/**
 * Contracts for the scouting workflow. Engine metric keys are the single key space: the MCP tools return readings
 * under the same keys, so an Agent claim can be checked against a tool result without translation.
 */

export {
  ABSTENTION_CODES,
  AbstentionReasonSchema,
  VerifiedAssessmentSchema,
  METHODOLOGY_REF_PATTERN,
  type AbstentionCode,
  type AbstentionReason,
  type VerifiedAssessment,
} from '@wonderscout/shared';

export const METRIC_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** Inbound request contract, shared with the browser. Defined once in @wonderscout/shared. */
export { ScoutingRequestSchema as WorkflowRequestSchema, type ScoutingRequest as WorkflowRequest } from '@wonderscout/shared';
export { DiscoveryAssessmentRequestSchema, type DiscoveryAssessmentRequest } from '@wonderscout/shared';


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

