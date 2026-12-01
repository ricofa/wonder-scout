import type { AgentAssessment, AbstentionReason, VerifiedAssessment } from './contracts.js';
import { parsePlayerStatsResult, type ToolInvocation } from './tool-evidence.js';

/** A retrieved methodology passage, as stored when cited. */
export type MethodologySource = VerifiedAssessment['methodologyRefs'][number];

/** An engine candidate, as stored. The Agent may only talk about these. */
export interface EngineCandidate {
  playerId: string;
  rank: number;
  fitScore: number | null;
  /** Metric keys the role requires. Claims outside this set are refused. */
  allowedMetricKeys: ReadonlySet<string>;
}

export type ValidationResult =
  | { ok: true; assessment: VerifiedAssessment }
  | { ok: false; reasons: AbstentionReason[] };

/** Tolerance for comparing a claim with a tool reading. Readings are exact decimals; this only absorbs JSON round-trips. */
const VALUE_TOLERANCE = 1e-9;

/**
 * Checks every claim of the Agent against the tool results recorded in this run. Any failure rejects the whole
 * assessment: a partly verified answer is not shown as verified.
 */
export function validateAgentAssessment(input: {
  assessment: AgentAssessment;
  snapshotId: string;
  engineCandidates: readonly EngineCandidate[];
  invocations: readonly ToolInvocation[];
  /** Methodology passages retrieved for this run. Only these chunk ids may be cited. */
  methodology: readonly MethodologySource[];
}): ValidationResult {
  const { assessment } = input;
  const reasons: AbstentionReason[] = [];
  const byId = new Map(input.engineCandidates.map((c) => [c.playerId, c]));

  // Methodology citations: every cited chunk must be one this run retrieved; a candidates verdict must cite some.
  const retrieved = new Map(input.methodology.map((m) => [m.chunkId, m]));
  const methodologyRefs: MethodologySource[] = [];
  for (const ref of assessment.methodologyRefs) {
    const source = retrieved.get(ref);
    if (source === undefined) {
      reasons.push({ code: 'methodology_unverified', message: 'a cited methodology chunk was not retrieved for this run' });
      continue;
    }
    methodologyRefs.push(source);
  }
  if (assessment.verdict === 'candidates_found' && assessment.methodologyRefs.length === 0) {
    reasons.push({ code: 'methodology_missing', message: 'a candidates verdict must cite at least one methodology chunk' });
  }

  if (assessment.verdict === 'insufficient_evidence') {
    if (reasons.length > 0) return { ok: false, reasons };
    return {
      ok: true,
      assessment: { verdict: 'insufficient_evidence', candidates: [], limitations: assessment.limitations, methodologyRefs },
    };
  }

  const verified: VerifiedAssessment['candidates'] = [];
  for (const candidate of assessment.candidates) {
    const engine = byId.get(candidate.playerId);
    if (engine === undefined) {
      reasons.push({ code: 'candidate_not_in_run', message: `player ${candidate.playerId} is not a candidate of this run` });
      continue;
    }

    const results = input.invocations
      .filter((i) => i.toolName === 'get_player_stats' && i.status === 'ok' && isPlayerInput(i.input, candidate.playerId))
      .map((i) => parsePlayerStatsResult(i.resultText));
    const source = results.find((r) => r !== undefined);
    if (source === undefined) {
      reasons.push({ code: 'evidence_unverified', message: `no successful get_player_stats result for ${candidate.playerId}` });
      continue;
    }
    if (source.snapshotId !== input.snapshotId) {
      reasons.push({ code: 'evidence_mismatch', message: `tool result for ${candidate.playerId} is from another snapshot` });
      continue;
    }

    const claims: VerifiedAssessment['candidates'][number]['claims'] = [];
    for (const claim of candidate.claims) {
      if (!engine.allowedMetricKeys.has(claim.metricKey)) {
        reasons.push({ code: 'evidence_mismatch', message: `metric ${claim.metricKey} is not required by the role` });
        continue;
      }
      const reading = source.metrics.find((m) => m.key === claim.metricKey);
      if (reading === undefined || !reading.observed || reading.value === null || reading.sourceRecordId === null) {
        reasons.push({ code: 'evidence_unverified', message: `${claim.metricKey} was not observed for ${candidate.playerId}` });
        continue;
      }
      if (Math.abs(reading.value - claim.value) > VALUE_TOLERANCE) {
        reasons.push({ code: 'evidence_mismatch', message: `${claim.metricKey} for ${candidate.playerId} does not match the tool result` });
        continue;
      }
      claims.push({ metricKey: claim.metricKey, value: claim.value, sourceRecordId: reading.sourceRecordId });
    }

    verified.push({
      playerId: candidate.playerId,
      rank: engine.rank,
      fitScore: engine.fitScore,
      summary: candidate.summary,
      claims,
    });
  }

  if (reasons.length > 0) return { ok: false, reasons };
  return {
    ok: true,
    assessment: { verdict: assessment.verdict, candidates: verified, limitations: assessment.limitations, methodologyRefs },
  };
}

function isPlayerInput(input: unknown, playerId: string): boolean {
  return typeof input === 'object' && input !== null && (input as { playerId?: unknown }).playerId === playerId;
}
