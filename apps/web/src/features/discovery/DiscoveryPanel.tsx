import { useMutation } from '@tanstack/react-query';
import {
  type AbstentionReason,
  DiscoveryAssessmentRequestSchema,
  type DiscoveryAssessmentRequest,
  DiscoveryRequestSchema,
  DiscoveryResultSchema,
  NINE_POSITION_FAMILIES,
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

/**
 * Position-first discovery. Lists players by nine position families, with a minimum-minutes preset (default 900).
 * "Find players" shows candidates only and stores nothing. "Run AI assessment" is a separate, explicit action: it saves
 * one discovery run and makes at most one AI call, never retried automatically. No role score is applied. Real-source
 * results are labelled as provider data, never as synthetic.
 */

const FAMILY_LABEL: Record<NinePositionFamily, string> = {
  GK: 'Goalkeeper',
  CB: 'Centre-back',
  FB: 'Full-back',
  DMF: 'Defensive midfielder',
  CMF: 'Central midfielder',
  AMF: 'Attacking midfielder',
  RWF: 'Right winger',
  LWF: 'Left winger',
  FW: 'Forward',
};

const PRESETS = [450, 900, 1350] as const;

const INPUT_CLASS =
  'rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const SOURCE_LABEL: Record<'provider-data' | 'synthetic-fixture', string> = {
  'provider-data': 'Provider data (not validated for scoring)',
  'synthetic-fixture': 'Synthetic demo data',
};

type MinutesChoice = { kind: 'preset'; value: (typeof PRESETS)[number] } | { kind: 'custom'; value: number };

const PROVENANCE_TEXT: Record<DiscoveryResult['dataProvenance'], string> = {
  'synthetic-fixture': 'Synthetic fixture data (not real players).',
  'provider-data': 'Provider data. Not validated for scoring.',
};

async function postDiscovery(body: DiscoveryRequest): Promise<DiscoveryResult> {
  const raw = await apiRequest<unknown>('/api/scouting/discovery', { method: 'POST', body });
  const parsed = DiscoveryResultSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(502, 'invalid_response', 'The WonderScout API returned an unexpected response.');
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
    throw new ApiError(502, 'invalid_response', 'The WonderScout API returned an unexpected response.');
  }
  return raw as DiscoveryAssessmentResponse;
}

function assessmentErrorMessage(error: unknown): string {
  if (error instanceof NetworkError) return 'Network problem. Try again.';
  if (error instanceof ApiError && error.status === 503) return 'AI assessment is not enabled on this server.';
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
    const parsed = DiscoveryAssessmentRequestSchema.safeParse({ discovery: built.value, brief });
    if (!parsed.success) return setFormError(parsed.error.issues[0]?.message ?? 'Check the scouting brief.');
    assess.mutate(parsed.data);
  }

  const result = mutation.data;
  const error = mutation.error;
  const assessment = assess.data;

  return (
    <Card className="space-y-4 p-4" aria-labelledby="discovery-heading">
      <div>
        <h2 id="discovery-heading" className="text-lg font-semibold">Discover by position</h2>
        <p className="text-sm text-muted-foreground">
          Lists players by position. No role score is applied. Find players saves nothing. An AI assessment saves one
          discovery run and makes at most one model call.
        </p>
      </div>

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
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Data source</dt>
            <dd className="font-medium">{SOURCE_LABEL[selectedSnapshot.provenance]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Season</dt>
            <dd className="font-medium">{selected.label}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Data as of</dt>
            <dd className="font-medium">{selectedSnapshot.dataAsOf}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Availability</dt>
            <dd className={selected.available ? 'font-medium' : 'font-medium text-error'}>
              {selected.available ? 'Available' : 'Unavailable'}: {selected.reason}
            </dd>
          </div>
        </dl>
      )}

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Season</legend>
        {discovery.seasons.map((s) => (
          <label key={s.season} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="discovery-season"
              value={s.season}
              checked={selected?.season === s.season}
              disabled={!s.available}
              onChange={() => setSeason(s.season)}
            />
            {s.label}
            {!s.available && <span className="text-muted-foreground">({s.reason})</span>}
          </label>
        ))}
      </fieldset>

      <fieldset className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <legend className="text-sm font-medium">Positions</legend>
        {NINE_POSITION_FAMILIES.map((family) => (
          <label key={family} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={families.includes(family)} onChange={() => toggleFamily(family)} />
            {FAMILY_LABEL[family]} ({family})
          </label>
        ))}
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Minimum minutes</legend>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {PRESETS.map((value) => (
            <label key={value} className="flex items-center gap-1">
              <input
                type="radio"
                name="discovery-minutes"
                checked={minutes.kind === 'preset' && minutes.value === value}
                onChange={() => setMinutes({ kind: 'preset', value })}
              />
              {value}{value === 900 ? ' (default)' : ''}
            </label>
          ))}
          <label className="flex items-center gap-1">
            <input
              type="radio"
              name="discovery-minutes"
              checked={minutes.kind === 'custom'}
              onChange={() => setMinutes({ kind: 'custom', value: 900 })}
            />
            Custom
          </label>
          {minutes.kind === 'custom' && (
            <input
              aria-label="Custom minutes"
              type="number"
              min={0}
              max={discovery.customMinutesMax}
              className={`w-28 ${INPUT_CLASS}`}
              value={minutes.value}
              onChange={(e) => setMinutes({ kind: 'custom', value: Number(e.target.value) })}
            />
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col">
          Min age
          <input type="number" min={16} max={25} className={`w-24 ${INPUT_CLASS}`} value={ageMin} onChange={(e) => setAgeMin(Number(e.target.value))} />
        </label>
        <label className="flex flex-col">
          Max age
          <input type="number" min={16} max={25} className={`w-24 ${INPUT_CLASS}`} value={ageMax} onChange={(e) => setAgeMax(Number(e.target.value))} />
        </label>
        <Button type="button" onClick={submit} disabled={mutation.isPending || families.length === 0}>
          {mutation.isPending ? 'Searching…' : 'Find players'}
        </Button>
      </div>

      <div className="space-y-2 text-sm">
        <label htmlFor="discovery-brief" className="block font-medium">
          Scouting brief (for the AI assessment)
        </label>
        <textarea
          id="discovery-brief"
          className={`w-full ${INPUT_CLASS}`}
          rows={3}
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={runAssessment}
            disabled={assess.isPending || families.length === 0}
          >
            {assess.isPending ? 'Assessing…' : 'Run AI assessment'}
          </Button>
          <span className="text-xs text-muted-foreground">
            Saves one discovery run and makes at most one AI call. It is not retried automatically.
          </span>
        </div>
      </div>

      {formError !== null && <Alert tone="error">{formError}</Alert>}
      {assess.error !== null && assess.error !== undefined && <Alert tone="error">{assessmentErrorMessage(assess.error)}</Alert>}
      {error !== null && error !== undefined && (
        <Alert tone="error">
          {error instanceof NetworkError ? 'Network problem. Try again.' : 'Discovery could not run. Check the settings and try again.'}
        </Alert>
      )}

      {result !== undefined && (
        <section aria-label="Discovery results" className="space-y-2">
          <p className="text-sm">
            {PROVENANCE_TEXT[result.dataProvenance]} Minimum {result.minimumMinutes} minutes. {result.candidates.length} candidates,{' '}
            {result.exclusions.length} excluded, {result.abstentions.length} unresolved.
          </p>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className="py-1">Player</th>
                <th>Position</th>
                <th>Minutes</th>
                <th>Age</th>
              </tr>
            </thead>
            <tbody>
              {result.candidates.map((c) => (
                <tr key={c.playerId} className="border-t">
                  <td className="py-1 font-mono text-xs">{c.playerId}</td>
                  <td>{c.position}</td>
                  <td>{c.minutes}</td>
                  <td>{c.age}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {assessment !== undefined && <AssessmentView result={assessment} />}
    </Card>
  );
}

function AssessmentView({ result }: { result: DiscoveryAssessmentResponse }) {
  const headline =
    result.status === 'validated'
      ? 'AI assessment stored.'
      : result.status === 'in_progress'
        ? 'Another request is still working on this run. Nothing was stored by this call.'
        : 'The AI assessment abstained.';
  return (
    <section aria-label="AI assessment" className="space-y-2 text-sm">
      <p>
        {headline}
        {result.replayed ? ' A stored result was returned.' : ''}
      </p>
      {result.reasons.map((reason) => (
        <p key={`${reason.code}-${reason.message}`} className="text-muted-foreground">
          {reason.message}
        </p>
      ))}
      {result.assessment !== null && result.assessment.candidates.length > 0 && (
        <ol className="list-decimal space-y-1 pl-5">
          {result.assessment.candidates.map((candidate) => (
            <li key={candidate.playerId}>
              <span className="font-mono text-xs">{candidate.playerId}</span> {candidate.summary}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
