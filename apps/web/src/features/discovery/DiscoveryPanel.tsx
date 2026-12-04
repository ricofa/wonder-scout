import { useMutation } from '@tanstack/react-query';
import {
  DiscoveryRequestSchema,
  DiscoveryResultSchema,
  NINE_POSITION_FAMILIES,
  type DiscoveryResult,
  type DiscoveryRequest,
  type MinutesSetting,
  type NinePositionFamily,
} from '@wonderscout/shared';
import { useState } from 'react';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { ApiError, apiRequest, NetworkError } from '../../lib/api';
import { useCatalogQuery } from '../scouting/scouting-api';

/**
 * Position-first discovery. Lists players by nine position families, with a minimum-minutes preset (default 900).
 * It shows candidates only: no role score, no assessment, nothing stored. Real-source results are labelled as provider
 * data, never as synthetic.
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

export function DiscoveryPanel() {
  const catalog = useCatalogQuery();
  const [season, setSeason] = useState<string | null>(null);
  const [families, setFamilies] = useState<NinePositionFamily[]>([]);
  const [minutes, setMinutes] = useState<MinutesChoice>({ kind: 'preset', value: 900 });
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(23);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({ mutationFn: postDiscovery });

  if (catalog.isPending) return <p className="text-sm text-muted-foreground">Loading discovery options…</p>;
  if (catalog.isError || catalog.data === undefined) {
    return <Alert tone="error">Discovery options could not be loaded.</Alert>;
  }

  const discovery = catalog.data.discovery;
  const selected = discovery.seasons.find((s) => s.season === (season ?? discovery.seasons.find((x) => x.available)?.season));

  function toggleFamily(family: NinePositionFamily) {
    setFamilies((current) => (current.includes(family) ? current.filter((f) => f !== family) : [...current, family]));
  }

  function submit() {
    setFormError(null);
    if (!selected?.snapshot) return setFormError('Choose a season with available data.');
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
    if (!parsed.success) return setFormError(parsed.error.issues[0]?.message ?? 'Check the discovery settings.');
    mutation.mutate(parsed.data);
  }

  const result = mutation.data;
  const error = mutation.error;

  return (
    <Card className="space-y-4 p-4" aria-labelledby="discovery-heading">
      <div>
        <h2 id="discovery-heading" className="text-lg font-semibold">Discover by position</h2>
        <p className="text-sm text-muted-foreground">
          Lists players by position. No role score is applied, and nothing is saved.
        </p>
      </div>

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
              className="w-28 rounded border px-2 py-1"
              value={minutes.value}
              onChange={(e) => setMinutes({ kind: 'custom', value: Number(e.target.value) })}
            />
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col">
          Min age
          <input type="number" min={16} max={25} className="w-24 rounded border px-2 py-1" value={ageMin} onChange={(e) => setAgeMin(Number(e.target.value))} />
        </label>
        <label className="flex flex-col">
          Max age
          <input type="number" min={16} max={25} className="w-24 rounded border px-2 py-1" value={ageMax} onChange={(e) => setAgeMax(Number(e.target.value))} />
        </label>
        <Button type="button" onClick={submit} disabled={mutation.isPending || families.length === 0}>
          {mutation.isPending ? 'Searching…' : 'Find players'}
        </Button>
      </div>

      {formError !== null && <Alert tone="error">{formError}</Alert>}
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
    </Card>
  );
}
