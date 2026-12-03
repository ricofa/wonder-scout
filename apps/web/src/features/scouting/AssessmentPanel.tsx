import {
  AbstentionReasonSchema,
  type CandidateView,
  type MeasuredComparison,
  type RunStatus,
  VerifiedAssessmentSchema,
  type VerifiedAssessment,
} from '@wonderscout/shared';
import { z } from 'zod';
import { Alert } from '../../components/ui/alert';
import { Card } from '../../components/ui/card';
import { formatMeasure } from './labels';

interface AssessmentPanelProps {
  status: RunStatus;
  candidates: CandidateView[];
  /** Metric key to label, from the role catalog. A key without a label is shown as its key, never dropped. */
  metricLabels: ReadonlyMap<string, string>;
}

/** Plain-language basis of an engine comparison. */
const BASIS_LABEL = {
  per90: 'per 90 minutes',
  rate_passthrough: 'rate as delivered',
} as const;

/**
 * The AI assessment. It is labelled as interpretation and kept apart from the measured results above it. Its numbers
 * are checked on the server against the engine evidence; the browser only displays what was stored.
 */
export function AssessmentPanel({ status, candidates, metricLabels }: AssessmentPanelProps) {
  return (
    <section aria-labelledby="assessment-heading">
      <Card className="flex flex-col gap-4 p-4 md:p-6">
        <div>
          <h2 id="assessment-heading" className="text-lg font-semibold">
            AI assessment
          </h2>
          <p className="text-sm text-muted-foreground">
            Interpretation written from the measured results above. Each claim is checked against the engine evidence.
          </p>
        </div>
        <AssessmentBody status={status} candidates={candidates} metricLabels={metricLabels} />
      </Card>
    </section>
  );
}

function AssessmentBody({ status, candidates, metricLabels }: AssessmentPanelProps) {
  const state: RunStatus['assessmentState'] = status.assessmentState;
  if (state === 'pending' || state === 'running') {
    return (
      <Alert tone="info" role="status">
        <p>
          {state === 'running' ? 'The AI assessment is being written.' : 'The AI assessment has not started yet.'} The
          measured results remain available and this section updates when it is ready.
        </p>
      </Alert>
    );
  }

  const stored = status.assessment;
  if (stored === null) {
    return <Alert tone="info">No AI assessment was stored for this investigation.</Alert>;
  }
  if (stored.status === 'failed') {
    return (
      <Alert tone="error">
        <p>The AI assessment failed. The measured results above are unaffected by this.</p>
      </Alert>
    );
  }
  if (stored.status === 'abstained') {
    const reasons = z.array(AbstentionReasonSchema).safeParse(stored.reasons);
    return (
      <div className="flex flex-col gap-5">
        <Alert tone="info">
          <p className="font-medium">The AI assessment did not make a claim for this investigation.</p>
          <p className="mt-1 text-sm">The measured comparisons below come from the engine and do not depend on it.</p>
        </Alert>
        <MeasuredComparisons comparisons={status.measuredComparisons} candidates={candidates} metricLabels={metricLabels} />
        {reasons.success && reasons.data.length > 0 ? (
          <div>
            <h3 className="text-sm font-semibold">Why no claim was made</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
              {reasons.data.map((reason, index) => (
                <li key={`${reason.code}-${index}`}>{reason.message}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );
  }

  const verified = VerifiedAssessmentSchema.safeParse(stored.assessment);
  if (!verified.success) {
    return (
      <Alert tone="error">
        <p>The stored assessment could not be verified for display. The measured results above are unaffected.</p>
      </Alert>
    );
  }
  return (
    <VerifiedBody
      assessment={verified.data}
      legacy={stored.legacy}
      currentRuleFindings={stored.currentRuleFindings}
      measuredComparisons={status.measuredComparisons}
      candidates={candidates}
      metricLabels={metricLabels}
    />
  );
}

/** Engine-computed comparisons across the whole shortlist. Shown whatever the Agent outcome. */
function MeasuredComparisons({
  comparisons,
  candidates,
  metricLabels,
}: {
  comparisons: MeasuredComparison[];
  candidates: CandidateView[];
  metricLabels: ReadonlyMap<string, string>;
}) {
  if (comparisons.length === 0) return null;
  const nameOf = new Map(candidates.map((candidate) => [candidate.playerId, candidate.displayName]));
  const namesOf = (playerIds: string[]) => playerIds.map((id) => nameOf.get(id) ?? 'Name unavailable').join(', ');
  return (
    <div>
      <h3 className="text-sm font-semibold">Measured comparisons</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Computed by the engine across all shortlisted players, not written by the AI.
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
        {comparisons.map((comparison) => (
          <li key={comparison.metricKey}>
            {metricLabels.get(comparison.metricKey) ?? comparison.metricKey} ({BASIS_LABEL[comparison.basis]},{' '}
            {comparison.candidateCount} players): highest {formatMeasure(comparison.highest.value, 2)} (
            {namesOf(comparison.highest.playerIds)}); lowest {formatMeasure(comparison.lowest.value, 2)} (
            {namesOf(comparison.lowest.playerIds)})
          </li>
        ))}
      </ul>
    </div>
  );
}

function VerifiedBody({
  assessment,
  legacy,
  currentRuleFindings,
  measuredComparisons,
  candidates,
  metricLabels,
}: {
  assessment: VerifiedAssessment;
  legacy: boolean;
  currentRuleFindings: { code: string; message: string }[];
  measuredComparisons: MeasuredComparison[];
  candidates: CandidateView[];
  metricLabels: ReadonlyMap<string, string>;
}) {
  const nameOf = new Map(candidates.map((candidate) => [candidate.playerId, candidate.displayName]));
  const ordered = [...assessment.candidates].sort((a, b) => a.rank - b.rank);
  // Text the current checks would refuse is kept out of view by default; the measured values are never hidden.
  const textFails = currentRuleFindings.length > 0;

  return (
    <div className="flex flex-col gap-5">
      {legacy ? (
        <Alert tone="info">
          <p className="text-sm">
            Legacy assessment: stored before measured comparisons and the current wording checks. Nothing was rewritten.
          </p>
        </Alert>
      ) : null}
      <p className="text-sm">
        <span className="font-medium">Verdict:</span>{' '}
        {assessment.verdict === 'candidates_found' ? 'Candidates were found.' : 'The evidence was insufficient.'}
      </p>

      {textFails ? (
        <Alert tone="error">
          <p className="text-sm">
            The written text below fails the current wording checks ({currentRuleFindings.map((r) => r.message).join('; ')}).
            It is hidden by default. The measured values are unaffected.
          </p>
        </Alert>
      ) : null}

      {ordered.length > 0 ? (
        <ol className="flex flex-col gap-4">
          {ordered.map((entry) => (
            <li key={entry.playerId} className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
              <p className="font-medium">
                {entry.rank}. {nameOf.get(entry.playerId) ?? 'Name unavailable'}
              </p>
              {textFails ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">Show written text (fails current checks)</summary>
                  <p className="mt-2">{entry.summary}</p>
                </details>
              ) : (
                <p className="text-sm">{entry.summary}</p>
              )}
              {entry.claims.length > 0 ? (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Measured values cited</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                    {entry.claims.map((claim) => (
                      <li key={`${claim.metricKey}-${claim.sourceRecordId}`}>
                        {metricLabels.get(claim.metricKey) ?? claim.metricKey}: {formatMeasure(claim.value, 2)}{' '}
                        <span className="text-xs text-muted-foreground">source {claim.sourceRecordId}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      <MeasuredComparisons comparisons={measuredComparisons} candidates={candidates} metricLabels={metricLabels} />

      {assessment.limitations.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">Limitations</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
            {assessment.limitations.map((limitation, index) => (
              <li key={`${index}-${limitation}`}>{limitation}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className="text-sm font-semibold">Methodology sources</h3>
        {assessment.methodologyRefs.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">No methodology source was cited for this assessment.</p>
        ) : (
          <ul className="mt-1 space-y-1 text-sm">
            {assessment.methodologyRefs.map((ref) => (
              <li key={ref.chunkId}>
                {ref.heading} <span className="text-muted-foreground">· version {ref.documentVersion} · {ref.usageRights}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
