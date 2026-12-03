import { render, screen, within } from '@testing-library/react';
import type { CandidateView, RunStatus, VerifiedAssessment } from '@wonderscout/shared';
import { describe, expect, it } from 'vitest';
import { AssessmentPanel } from './AssessmentPanel';

const ALICE = '10000000-0000-4000-8000-000000000001';
const BEN = '10000000-0000-4000-8000-000000000002';

const candidates = [
  { playerId: ALICE, displayName: 'Alice Synthetic', rank: 1 },
  { playerId: BEN, displayName: 'Ben Synthetic', rank: 2 },
] as unknown as CandidateView[];

const assessment: VerifiedAssessment = {
  verdict: 'candidates_found',
  candidates: [
    {
      playerId: ALICE,
      rank: 1,
      fitScore: 81.14,
      summary: 'Shortlisted as a chance creator.',
      claims: [{ metricKey: 'assists', value: 7, sourceRecordId: 'src-a' }],
    },
    {
      playerId: BEN,
      rank: 2,
      fitScore: 79.24,
      summary: 'Shortlisted as a creator.',
      claims: [{ metricKey: 'assists', value: 9, sourceRecordId: 'src-b' }],
    },
  ],
  limitations: ['Values are season counts normalised to a per-minute basis.'],
  methodologyRefs: [],
  comparisons: [
    {
      metricKey: 'assists',
      basis: 'per90',
      candidateCount: 2,
      highest: { value: 9, playerIds: [BEN] },
      lowest: { value: 7, playerIds: [ALICE] },
    },
  ],
};

function statusWith(stored: unknown): RunStatus {
  return {
    assessmentState: 'stored',
    measuredComparisons: [],
    assessment: { legacy: false, currentRuleFindings: [], ...(stored as object) },
  } as unknown as RunStatus;
}

const metricLabels = new Map([['assists', 'Assists']]);

describe('AssessmentPanel', () => {
  it('shows server-computed comparisons by name, labelled as computed rather than written by the AI', () => {
    render(
      <AssessmentPanel
        status={{ ...statusWith({ status: 'validated', assessment }), measuredComparisons: assessment.comparisons }}
        candidates={candidates}
        metricLabels={metricLabels}
      />,
    );

    const heading = screen.getByRole('heading', { name: 'Measured comparisons' });
    const section = heading.parentElement as HTMLElement;
    expect(within(section).getByText(/Computed by the engine across all shortlisted players/)).toBeInTheDocument();
    expect(within(section).getByText(/Assists \(per 90 minutes, 2 players\): highest 9\.00 \(Ben Synthetic\); lowest 7\.00 \(Alice Synthetic\)/)).toBeInTheDocument();
  });

  it('omits the comparison block for a stored assessment that has none', () => {
    render(
      <AssessmentPanel
        status={statusWith({ status: 'validated', assessment: { ...assessment, comparisons: [] } })}
        candidates={candidates}
        metricLabels={metricLabels}
      />,
    );
    expect(screen.queryByRole('heading', { name: 'Measured comparisons' })).not.toBeInTheDocument();
  });

  it('shows an honest abstention with its reasons and no AI claims', () => {
    render(
      <AssessmentPanel
        status={statusWith({
          status: 'abstained',
          assessment: null,
          reasons: [{ code: 'narrative_incomplete', message: 'the summary does not end with a complete sentence' }],
        })}
        candidates={candidates}
        metricLabels={metricLabels}
      />,
    );

    expect(screen.getByText('The AI assessment did not make a claim for this investigation.')).toBeInTheDocument();
    expect(screen.getByText('the summary does not end with a complete sentence')).toBeInTheDocument();
    expect(screen.queryByText('Shortlisted as a chance creator.')).not.toBeInTheDocument();
  });
});

describe('AssessmentPanel: abstention and current-rule findings', () => {
  it('keeps measured comparisons visible when the narrative was refused', () => {
    render(
      <AssessmentPanel
        status={{
          ...statusWith({ status: 'abstained', assessment: null, reasons: [{ code: 'comparative_unverified', message: 'x' }] }),
          measuredComparisons: assessment.comparisons,
        }}
        candidates={candidates}
        metricLabels={metricLabels}
      />,
    );
    expect(screen.getByText(/did not make a claim/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Measured comparisons' })).toBeInTheDocument();
    expect(screen.getByText(/Assists \(per 90 minutes, 2 players\)/)).toBeInTheDocument();
  });

  it('hides text that fails the current checks behind a collapsed section, and labels a legacy row', () => {
    const { container } = render(
      <AssessmentPanel
        status={{
          ...statusWith({
            status: 'validated',
            assessment,
            legacy: true,
            currentRuleFindings: [{ code: 'comparative_unverified', message: 'the summary states a comparison' }],
          }),
          measuredComparisons: assessment.comparisons,
        }}
        candidates={candidates}
        metricLabels={metricLabels}
      />,
    );
    expect(screen.getByText(/Legacy assessment/)).toBeInTheDocument();
    expect(screen.getByText(/fails the current wording checks/)).toBeInTheDocument();
    const details = container.querySelectorAll('details');
    expect(details.length).toBeGreaterThan(0);
    details.forEach((d) => expect(d.open).toBe(false));
    // The measured comparisons stay visible even when the text is hidden.
    expect(screen.getByRole('heading', { name: 'Measured comparisons' })).toBeInTheDocument();
  });
});
