import {
  NO_POPULATION_FACTS,
  checkAgeLimitation,
  checkLimitation,
  checkSummary,
  checkSummaryNumbers,
  claimsAgeAbsent,
  computeMeasuredComparisons,
  derivedLimitations,
  hasDobGap,
  populationLimitations,
  type AbstentionReason,
  type MeasuredComparison,
  type Normalization,
  type PopulationFacts,
  type VerifiedAssessment,
} from '@wonderscout/shared';
import type { AgentAssessment } from './contracts.js';
import { candidateRefFor } from './candidate-refs.js';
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
  /** The engine's stored age, from the persisted run result. Absent when unknown; then no age limitation is refused. */
  age?: number | undefined;
  /** The engine's stored evidence per metric. Absent when the evidence is unknown; then nothing is compared on it. */
  metricEvidence?: ReadonlyMap<string, EngineMetricEvidence>;
}

/** The engine's comparable value for one metric. `normalizedValue` is per-90 for counts and the rate itself otherwise. */
export interface EngineMetricEvidence {
  normalization: Normalization;
  normalizedValue: number;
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
  /** Engine facts about the whole discovered population. Absent for tactical runs. */
  population?: PopulationFacts;
  /** Limitations the engine records for this assessment (for example, measures that were not requested). Discovery only. */
  engineLimitations?: readonly string[];
}): ValidationResult {
  const { assessment } = input;
  const reasons: AbstentionReason[] = [];
  const byId = new Map(input.engineCandidates.map((c) => [c.playerId, c]));
  const population = input.population ?? NO_POPULATION_FACTS;
  const populationDobGap = hasDobGap(population);
  const engineLines = input.engineLimitations ?? [];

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
    const limitations = composeLimitations(population, engineLines, assessment.limitations, populationDobGap);
    return {
      ok: true,
      assessment: {
        verdict: 'insufficient_evidence',
        candidates: [],
        limitations,
        methodologyRefs,
        comparisons: [],
      },
    };
  }

  // Free-text checks run on every Agent summary, even one whose claims already failed, so a rejection lists all faults.
  for (const candidate of assessment.candidates) {
    reasons.push(...checkSummary(candidate.summary));
  }

  const verified: VerifiedAssessment['candidates'] = [];
  for (const candidate of assessment.candidates) {
    const engine = byId.get(candidate.playerId);
    if (engine === undefined) {
      reasons.push({ code: 'candidate_not_in_run', message: `player ${candidate.playerId} is not a candidate of this run` });
      continue;
    }

    const results = input.invocations
      .filter((i) => i.toolName === 'get_player_stats' && i.status === 'ok' && isPlayerInput(i.input, candidate.playerId, candidateRefFor(engine.rank)))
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

    // Numbers in the free text must be evidence: a returned reading, the engine's per-90 value for a role metric, the age
    // or the rank. Any other number is refused, so the prose cannot state figures the run never retrieved.
    const grounded: number[] = [
      ...source.metrics.flatMap((m) => (m.observed && m.value !== null ? [m.value] : [])),
      ...[...engine.allowedMetricKeys].flatMap((key) => {
        const evidence = engine.metricEvidence?.get(key);
        return evidence === undefined ? [] : [evidence.normalizedValue];
      }),
      ...(engine.age === undefined ? [] : [engine.age]),
      engine.rank,
    ];
    reasons.push(...checkSummaryNumbers(candidate.summary, grounded));

    verified.push({
      playerId: candidate.playerId,
      rank: engine.rank,
      fitScore: engine.fitScore,
      summary: candidate.summary,
      claims,
    });
  }

  // Limitations are checked against the normalisation the engine stored for every claimed value. If any value's
  // normalisation is unknown, no contradiction can be shown, so no limitation is refused on that ground.
  const normalizations = verified.flatMap((v) =>
    v.claims.map((claim) => byId.get(v.playerId)?.metricEvidence?.get(claim.metricKey)?.normalization),
  );
  const knownNormalizations = normalizations.every((n): n is Normalization => n !== undefined) ? normalizations : [];
  const everyCandidateHasAge = input.engineCandidates.every((c) => c.age !== undefined);
  for (const limitation of assessment.limitations) {
    reasons.push(...checkLimitation(limitation, knownNormalizations));
    // An age-absence limitation is a restatement, not a contradiction, when the engine recorded a date-of-birth gap for
    // a player in the population. The engine line states that fact, so the Agent's copy is dropped (see composeLimitations).
    if (restatesPopulationGap(limitation, everyCandidateHasAge, populationDobGap)) continue;
    reasons.push(...checkAgeLimitation(limitation, everyCandidateHasAge));
  }

  if (reasons.length > 0) return { ok: false, reasons };

  const ages = everyCandidateHasAge ? input.engineCandidates.map((c) => c.age as number) : null;
  return {
    ok: true,
    assessment: {
      verdict: assessment.verdict,
      candidates: verified,
      limitations: composeLimitations(
        population,
        [...engineLines, ...derivedLimitations(knownNormalizations, ages)],
        assessment.limitations,
        populationDobGap && everyCandidateHasAge,
      ),
      methodologyRefs,
      comparisons: computeComparisons(input.engineCandidates),
    },
  };
}

/**
 * True when an Agent limitation only says age or date-of-birth evidence is absent, and the engine recorded a
 * date-of-birth gap for the population. Such a limitation is dropped: it repeats an engine fact instead of contradicting
 * the candidates' stored ages. Without a gap it stays a contradiction and is refused.
 */
function restatesPopulationGap(limitation: string, everyCandidateHasAge: boolean, populationDobGap: boolean): boolean {
  return everyCandidateHasAge && populationDobGap && claimsAgeAbsent(limitation);
}

/**
 * The stored limitations, in order: deterministic population facts from the engine, then the engine's candidate-level
 * facts, then the Agent's own analytical limitations. Duplicates are removed. Agent age-absence restatements are dropped
 * when they are already recorded by the engine.
 */
function composeLimitations(
  population: PopulationFacts,
  candidateLines: readonly string[],
  agentLimitations: readonly string[],
  dropAgeAbsence: boolean,
): string[] {
  const out: string[] = [];
  for (const line of [...populationLimitations(population), ...candidateLines]) {
    if (!out.includes(line)) out.push(line);
  }
  for (const line of agentLimitations) {
    if (dropAgeAbsence && claimsAgeAbsent(line)) continue;
    if (!out.includes(line)) out.push(line);
  }
  return out;
}

/**
 * Measured comparisons for the stored assessment, from the engine evidence of the whole shortlist. A metric counts only
 * when the role requires it for every candidate. The computation itself lives in `@wonderscout/shared`, where the read
 * path also uses it for abstained runs.
 */
export function computeComparisons(shortlist: readonly EngineCandidate[]): MeasuredComparison[] {
  return computeMeasuredComparisons(
    shortlist.map((candidate) => ({
      playerId: candidate.playerId,
      values: [...(candidate.metricEvidence ?? new Map()).entries()]
        .filter(([metricKey]) => candidate.allowedMetricKeys.has(metricKey))
        .map(([metricKey, evidence]) => ({ metricKey, normalization: evidence.normalization, normalizedValue: evidence.normalizedValue })),
    })),
  );
}

/** A call on this candidate: its canonical id, or its short reference (Prompt 25D). The reference resolves to the id before the server is called. */
function isPlayerInput(input: unknown, playerId: string, ref: string): boolean {
  if (typeof input !== 'object' || input === null) return false;
  const value = (input as { playerId?: unknown }).playerId;
  return value === playerId || value === ref;
}
