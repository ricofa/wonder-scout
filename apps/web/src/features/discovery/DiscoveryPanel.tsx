import { useMutation } from '@tanstack/react-query';
import {
  type AbstentionReason,
  ASSESSMENT_CANDIDATE_LIMITS,
  DEFAULT_ASSESSMENT_CANDIDATE_LIMIT,
  DiscoveryAssessmentRequestSchema,
  type DiscoveryAssessmentRequest,
  DiscoveryRequestSchema,
  DiscoveryResultSchema,
  type DiscoveryResult,
  type DiscoveryRequest,
  type MinutesSetting,
  type NinePositionFamily,
  type VerifiedAssessment,
} from '@wonderscout/shared';
import { useState } from 'react';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { ApiError, apiRequest, NetworkError } from '../../lib/api';
import { useCatalogQuery } from '../scouting/scouting-api';
import { PositionPitch } from './PositionPitch';
import { SegmentedControl } from './SegmentedControl';

/**
 * Position-first discovery, in three separate steps:
 *  1. Scouting criteria: season and data source, positions, minimum minutes, age range.
 *  2. Discovery results: "Find players" lists candidates. It stores nothing and makes no AI call.
 *  3. AI assessment: an explicit action. It saves one discovery run and makes at most one model call, never retried.
 * No role score is applied. Provider data is labelled as such; synthetic data only when the selected snapshot is synthetic.
 */

const PRESETS = [450, 900, 1350] as const;
const CUSTOM = 'custom' as const;
type MinutesChoice = { kind: 'preset'; value: (typeof PRESETS)[number] } | { kind: 'custom'; value: number };

const INPUT_CLASS =
  'h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

const SOURCE_LABEL: Record<'provider-data' | 'synthetic-fixture', string> = {
  'provider-data': 'Provider data (not validated for scoring)',
  'synthetic-fixture': 'Synthetic demo data',
};

const PROVENANCE_TEXT: Record<DiscoveryResult['dataProvenance'], string> = {
  'synthetic-fixture': 'Synthetic demo data, not real players.',
  'provider-data': 'Provider data. Not validated for scoring.',
};

/** Plain-language reasons for the server's codes. Unknown codes get a neutral line, never a raw code in the main view. */
const ABSTENTION_TEXT: Record<string, string> = {
  dob_unverified: 'Date of birth is not verified, so age cannot be checked.',
  invalid_minutes: 'Minutes could not be read reliably.',
};
const EXCLUSION_TEXT: Record<string, string> = {
  age_out_of_range: 'outside the age range',
  below_minimum_minutes: 'below the minimum minutes',
};

async function postDiscovery(body: DiscoveryRequest): Promise<DiscoveryResult> {
  const raw = await apiRequest<unknown>('/api/scouting/discovery', { method: 'POST', body });
  const parsed = DiscoveryResultSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(502, 'invalid_response', 'The discovery response did not match the expected format.');
  return parsed.data;
}

/** The stored result of one discovery assessment, as the API returns it. */
interface DiscoveryAssessmentResponse {
  runId: string;
  engineOutcome: 'candidates_found' | 'insufficient_evidence' | null;
  status: 'validated' | 'abstained' | 'in_progress';
  replayed: boolean;
  assessment: VerifiedAssessment | null;
  reasons: AbstentionReason[];
}

async function postDiscoveryAssessment(body: DiscoveryAssessmentRequest): Promise<DiscoveryAssessmentResponse> {
  const raw = await apiRequest<unknown>('/api/scouting/discovery/assessments', { method: 'POST', body });
  if (typeof raw !== 'object' || raw === null || !('status' in raw) || !('runId' in raw)) {
    throw new ApiError(502, 'invalid_response', 'The assessment response did not match the expected format.');
  }
  return raw as DiscoveryAssessmentResponse;
}

function discoveryErrorMessage(error: unknown): string {
  if (error instanceof NetworkError) return 'Network problem. Try again.';
  if (error instanceof ApiError && error.code === 'invalid_response') {
    return `${error.message} Nothing was listed. Try again.`;
  }
  return 'Discovery could not run. Check the criteria and try again.';
}

function assessmentErrorMessage(error: unknown): string {
  if (error instanceof NetworkError) return 'Network problem. Try again.';
  if (error instanceof ApiError && error.status === 503) return 'AI assessment is not enabled on this server.';
  if (error instanceof ApiError && error.code === 'invalid_response') return `${error.message} Try again.`;
  return 'The AI assessment could not run. Check the brief and try again.';
}

export function DiscoveryPanel() {
  const catalog = useCatalogQuery();
  const [season, setSeason] = useState<string | null>(null);
  const [families, setFamilies] = useState<NinePositionFamily[]>([]);
  const [minutes, setMinutes] = useState<MinutesChoice>({ kind: 'preset', value: 900 });
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(23);
  const [formError, setFormError] = useState<string | null>(null);

  const [brief, setBrief] = useState('');
  const [candidateLimit, setCandidateLimit] = useState<number>(DEFAULT_ASSESSMENT_CANDIDATE_LIMIT);
  const mutation = useMutation({ mutationFn: postDiscovery });
  // One explicit POST per click. No retry: a repeat call would create another run and another paid AI call.
  const assess = useMutation({ mutationFn: postDiscoveryAssessment, retry: false });

  if (catalog.isPending) return <p className="text-sm text-muted-foreground">Loading discovery options…</p>;
  if (catalog.isError || catalog.data === undefined) {
    return <Alert tone="error">Discovery options could not be loaded.</Alert>;
  }

  const discovery = catalog.data.discovery;
  // Default to real provider data when a season offers it; otherwise the first available season, which the banner labels as synthetic.
  const defaultSeason = (
    discovery.seasons.find((s) => s.available && s.snapshot?.provenance === 'provider-data') ??
    discovery.seasons.find((s) => s.available)
  )?.season;
  const selected = discovery.seasons.find((s) => s.season === (season ?? defaultSeason));
  const selectedSnapshot = selected?.snapshot ?? null;
  const isSynthetic = selectedSnapshot?.provenance === 'synthetic-fixture';

  function toggleFamily(family: NinePositionFamily) {
    setFamilies((current) => (current.includes(family) ? current.filter((f) => f !== family) : [...current, family]));
  }

  /** The validated discovery request for the current settings, or the first message to show the user. */
  function buildRequest(): { ok: true; value: DiscoveryRequest } | { ok: false; message: string } {
    if (!selected?.snapshot) return { ok: false, message: 'Choose a season with available data.' };
    const minutesSetting: MinutesSetting = minutes.kind === 'preset' ? minutes.value : { custom: minutes.value };
    const candidate = {
      snapshotId: selected.snapshot.snapshotId,
      season: selected.season,
      families,
      evaluationDate: selected.snapshot.dataAsOf,
      ageMin,
      ageMax,
      minutes: minutesSetting,
    };
    const parsed = DiscoveryRequestSchema.safeParse(candidate);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Check the discovery settings.' };
    return { ok: true, value: parsed.data };
  }

  function submit() {
    setFormError(null);
    const built = buildRequest();
    if (!built.ok) return setFormError(built.message);
    mutation.mutate(built.value);
  }

  function runAssessment() {
    setFormError(null);
    const built = buildRequest();
    if (!built.ok) return setFormError(built.message);
    const parsed = DiscoveryAssessmentRequestSchema.safeParse({ discovery: built.value, brief, candidateLimit });
    if (!parsed.success) return setFormError(parsed.error.issues[0]?.message ?? 'Check the scouting brief.');
    assess.mutate(parsed.data);
  }

  const result = mutation.data;
  const error = mutation.error;
  const assessment = assess.data;
  const nameById = new Map((result?.candidates ?? []).map((c) => [c.playerId, c.displayName]));

  return (
    <section aria-labelledby="discovery-heading" className="space-y-6">
      <div>
        <h2 id="discovery-heading" className="text-lg font-semibold tracking-tight">
          Discover by position
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Find players by position, minutes and age. Listing saves nothing. An AI assessment is a separate, explicit step.
        </p>
      </div>

      {/* 1. Criteria */}
      <Card className="space-y-6 p-5" aria-labelledby="criteria-heading">
        <header className="flex items-baseline gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">1</span>
          <h3 id="criteria-heading" className="font-semibold">
            Scouting criteria
          </h3>
        </header>

        {isSynthetic ? (
          <Alert tone="info">
            <strong className="font-semibold">Synthetic demo data — not real player statistics.</strong> Results come from
            generated demo players.
          </Alert>
        ) : null}

        {selected === undefined || selectedSnapshot === null ? (
          <Alert tone="info">
            No season has available data for position discovery, so nothing can be listed or assessed. Nothing is shown from
            other data sources.
          </Alert>
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-md border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Data source</dt>
              <dd className="mt-0.5 font-medium">{SOURCE_LABEL[selectedSnapshot.provenance]}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Season</dt>
              <dd className="mt-0.5 font-medium">{selected.label}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Data as of</dt>
              <dd className="mt-0.5 font-medium">{selectedSnapshot.dataAsOf}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Availability</dt>
              <dd className={selected.available ? 'mt-0.5 font-medium text-primary' : 'mt-0.5 font-medium text-error'}>
                {selected.available ? 'Available' : 'Unavailable'}
                {selected.available ? '' : `: ${selected.reason}`}
              </dd>
            </div>
          </dl>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Season</p>
          <SegmentedControl
            label="Season"
            value={selected?.season}
            onChange={(value) => setSeason(value)}
            options={discovery.seasons.map((s) => ({
              value: s.season,
              label: s.available ? s.label : `${s.label} (no data)`,
              disabled: !s.available,
            }))}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Positions</p>
          <PositionPitch selected={families} onToggle={toggleFamily} />
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">Minimum minutes</p>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                label="Minimum minutes"
                value={minutes.kind === 'preset' ? minutes.value : CUSTOM}
                onChange={(value) =>
                  value === CUSTOM ? setMinutes({ kind: 'custom', value: 900 }) : setMinutes({ kind: 'preset', value })
                }
                options={[
                  ...PRESETS.map((value) => ({ value, label: value === 900 ? `${value} · default` : String(value) })),
                  { value: CUSTOM, label: 'Custom' },
                ]}
              />
              {minutes.kind === 'custom' && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="sr-only">Custom minutes</span>
                  <input
                    aria-label="Custom minutes"
                    type="number"
                    min={0}
                    max={discovery.customMinutesMax}
                    className={`w-28 ${INPUT_CLASS}`}
                    value={minutes.value}
                    onChange={(e) => setMinutes({ kind: 'custom', value: Number(e.target.value) })}
                  />
                  <span className="text-muted-foreground">minutes</span>
                </label>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Age range</p>
            <div className="flex items-center gap-3 text-sm">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">From</span>
                <input
                  aria-label="From"
                  type="number"
                  min={16}
                  max={25}
                  className={`w-24 ${INPUT_CLASS}`}
                  value={ageMin}
                  onChange={(e) => setAgeMin(Number(e.target.value))}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">To</span>
                <input
                  aria-label="To"
                  type="number"
                  min={16}
                  max={25}
                  className={`w-24 ${INPUT_CLASS}`}
                  value={ageMax}
                  onChange={(e) => setAgeMax(Number(e.target.value))}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">Lists candidates only. Saves nothing and makes no AI call.</p>
          <Button type="button" onClick={submit} disabled={mutation.isPending || families.length === 0} className="sm:min-w-40">
            {mutation.isPending ? 'Finding players…' : 'Find players'}
          </Button>
        </div>
        {formError !== null && <Alert tone="error">{formError}</Alert>}
        {error !== null && error !== undefined && <Alert tone="error">{discoveryErrorMessage(error)}</Alert>}
      </Card>

      {/* 2. Results */}
      <Card className="space-y-4 p-5" aria-labelledby="results-heading" aria-live="polite">
        <header className="flex items-baseline gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">2</span>
          <h3 id="results-heading" className="font-semibold">
            Discovery results
          </h3>
        </header>

        {result === undefined ? (
          <p className="text-sm text-muted-foreground">
            {mutation.isPending
              ? 'Searching the population…'
              : 'Choose positions and press Find players to list candidates. Nothing is listed until you do.'}
          </p>
        ) : (
          <DiscoveryResults result={result} />
        )}
      </Card>

      {/* 3. AI assessment */}
      <Card className="space-y-4 p-5" aria-labelledby="assessment-heading">
        <header className="flex items-baseline gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">3</span>
          <h3 id="assessment-heading" className="font-semibold">
            AI assessment
          </h3>
        </header>

        <div className="space-y-2">
          <label htmlFor="discovery-brief" className="block text-sm font-medium">
            Scouting brief
          </label>
          <textarea
            id="discovery-brief"
            className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            rows={3}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Candidates to assess</p>
          <SegmentedControl
            label="Candidates to assess"
            value={candidateLimit}
            onChange={setCandidateLimit}
            options={ASSESSMENT_CANDIDATE_LIMITS.map((value) => ({
              value,
              label: value === DEFAULT_ASSESSMENT_CANDIDATE_LIMIT ? `${value} · default` : String(value),
            }))}
          />
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-prose text-sm text-muted-foreground">
            Makes one AI call that describes the first {candidateLimit} candidates in rank order, and saves one discovery run.
            It is not retried automatically. Discovery results are not limited by this choice.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={runAssessment}
            disabled={assess.isPending || families.length === 0}
            className="sm:min-w-44"
          >
            {assess.isPending ? 'Assessing…' : 'Run AI assessment'}
          </Button>
        </div>

        {assess.error !== null && assess.error !== undefined && <Alert tone="error">{assessmentErrorMessage(assess.error)}</Alert>}
        {assessment !== undefined && <AssessmentView result={assessment} nameById={nameById} />}
      </Card>
    </section>
  );
}

function DiscoveryResults({ result }: { result: DiscoveryResult }) {
  const count = result.candidates.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <p className="font-medium text-foreground">
          {count === 0 ? 'No players matched these criteria.' : `${count} ${count === 1 ? 'candidate' : 'candidates'} found.`}
        </p>
        <p className="text-muted-foreground">
          {PROVENANCE_TEXT[result.dataProvenance]} Minimum {result.minimumMinutes} minutes.
        </p>
      </div>

      {count === 0 ? (
        <Alert tone="info">Try a lower minimum-minutes floor, a wider age range, or more positions.</Alert>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Player</th>
                <th scope="col" className="px-3 py-2 font-medium">Club</th>
                <th scope="col" className="px-3 py-2 font-medium">Position</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Age</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Minutes</th>
              </tr>
            </thead>
            <tbody>
              {result.candidates.map((c) => (
                <tr key={c.playerId} className="border-t border-border">
                  <td className="px-3 py-2 font-medium">
                    {c.displayName ?? <span className="text-muted-foreground">Name not recorded</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{c.teamName ?? '—'}</td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{c.position}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.age}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.minutes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(result.exclusions.length > 0 || result.abstentions.length > 0) && (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {result.exclusions.length > 0 && (
            <li>
              {result.exclusions.length} {result.exclusions.length === 1 ? 'player' : 'players'} left out:{' '}
              {summariseCodes(result.exclusions.map((e) => e.code), EXCLUSION_TEXT)}.
            </li>
          )}
          {result.abstentions.length > 0 && (
            <li>
              {result.abstentions.length} {result.abstentions.length === 1 ? 'player' : 'players'} could not be fully checked:{' '}
              {summariseCodes(result.abstentions.map((a) => a.code), ABSTENTION_TEXT)}.
            </li>
          )}
        </ul>
      )}

      <details className="rounded-md border border-border bg-muted/30 p-3 text-sm">
        <summary className="cursor-pointer font-medium text-muted-foreground">Technical details</summary>
        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Snapshot</dt>
            <dd className="break-all font-mono">{result.snapshotId}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Season</dt>
            <dd className="font-mono">{result.season}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Player identifiers</dt>
            <dd className="font-mono break-all">{result.candidates.map((c) => c.playerId).join(', ') || 'none'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Abstention codes</dt>
            <dd className="font-mono">{[...new Set(result.abstentions.map((a) => a.code))].join(', ') || 'none'}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

/** "3 unverified date of birth" style summary: each code is named once with its count, in plain words. */
function summariseCodes(codes: readonly string[], text: Record<string, string>): string {
  const counts = new Map<string, number>();
  for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts.entries()].map(([code, n]) => `${n} ${text[code] ?? 'without enough verified evidence'}`).join('; ');
}

function AssessmentView({
  result,
  nameById,
}: {
  result: DiscoveryAssessmentResponse;
  nameById: Map<string, string | null>;
}) {
  const headline =
    result.status === 'validated'
      ? 'AI assessment stored.'
      : result.status === 'in_progress'
        ? 'Another request is still working on this run. Nothing was stored by this call.'
        : 'The AI assessment abstained. Nothing was stored as an assessment.';
  return (
    <section aria-label="AI assessment result" className="space-y-3 text-sm">
      <p className={result.status === 'validated' ? 'font-medium text-primary' : 'font-medium text-foreground'}>
        {headline}
        {result.replayed ? ' A stored result was returned.' : ''}
      </p>
      {result.reasons.map((reason) => (
        <p key={`${reason.code}-${reason.message}`} className="text-muted-foreground">
          {reason.message}
        </p>
      ))}
      {result.assessment !== null && result.assessment.candidates.length > 0 && (
        <ol className="space-y-2">
          {result.assessment.candidates.map((candidate) => (
            <li key={candidate.playerId} className="rounded-md border border-border p-3">
              <p className="font-medium">
                {candidate.rank}. {nameById.get(candidate.playerId) ?? 'Candidate'}
              </p>
              <p className="mt-1 text-muted-foreground">{candidate.summary}</p>
            </li>
          ))}
        </ol>
      )}
      <details className="rounded-md border border-border bg-muted/30 p-3">
        <summary className="cursor-pointer font-medium text-muted-foreground">Technical details</summary>
        <dl className="mt-3 grid gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">Run</dt>
            <dd className="font-mono break-all">{result.runId}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Engine outcome</dt>
            <dd className="font-mono">{result.engineOutcome ?? 'none'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Reason codes</dt>
            <dd className="font-mono">{result.reasons.map((r) => r.code).join(', ') || 'none'}</dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
