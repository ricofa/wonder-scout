import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  type CatalogResponse,
  type RoleCatalog,
  type RunSummary,
  ScoutingRequestSchema,
  type ScoutingRequest,
} from '@wonderscout/shared';
import { Info } from 'lucide-react';
import { useRef } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { ApiError, NetworkError } from '../../lib/api';
import {
  AmbiguousSubmitError,
  submitScoutingRun,
} from '../scouting/submit-scouting';
import {
  fetchRecentRuns,
  postScoutingRun,
  scoutingKeys,
  useCatalogQuery,
  useRecentRunsQuery,
} from '../scouting/scouting-api';
import { formatDate, formatSeasonCode, outcomeLabel, RUN_STATUS_LABEL } from '../scouting/labels';
import {
  AGE_DEFAULT_MAX,
  AGE_DEFAULT_MIN,
  AGE_MAX_BOUND,
  AGE_MIN_BOUND,
  AGE_RANGE_MESSAGE,
  buildScoutingRequest,
  type DiscoverFormValues,
  discoverFormSchema,
} from './discover-schema';

const SELECT_CLASS =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
const TEXTAREA_CLASS =
  'flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The key and payload of the current submit intent. Retries of the same intent reuse both. */
interface Intent {
  key: string;
  startedAt: number;
  contentKey: string;
  /** The exact request sent under `key`. A retry resends this object, never a rebuilt one. */
  payload: ScoutingRequest;
}

function roleAvailability(role: RoleCatalog | undefined, season: string) {
  return role?.availability.find((entry) => entry.season === season);
}

function submitErrorMessage(error: unknown): string {
  if (error instanceof AmbiguousSubmitError) {
    return 'WonderScout could not confirm whether the investigation started. Check and retry; the same request will not create a duplicate.';
  }
  if (error instanceof NetworkError) return 'The WonderScout API could not be reached. Check your connection and try again.';
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has ended. Sign in again to start an investigation.';
    if (error.status === 429) return 'Too many investigations were started recently. Wait a moment before trying again.';
    if (error.status >= 500) return 'WonderScout could not start the investigation. Try again later.';
    return error.message;
  }
  return 'The investigation could not be started. Try again.';
}

export function DiscoverPanel() {
  const catalogQuery = useCatalogQuery();

  return (
    <section aria-labelledby="tactical-heading" className="flex flex-col gap-6">
      <div>
        <h2 id="tactical-heading" className="text-lg font-semibold leading-7">
          Tactical scouting
        </h2>
        <p className="mt-1 text-sm leading-[22px] text-muted-foreground">
          Legacy role scoring. Describe the young player you are looking for; WonderScout ranks candidates for a tactical
          role on synthetic demo data only.
        </p>
      </div>

      <Alert tone="info" className="flex items-start gap-3">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
        <p>
          <strong className="font-semibold">Synthetic demo data — not real player statistics.</strong>{' '}
          Tactical scouting only runs on generated demo players. It never uses provider data.
        </p>
      </Alert>

      <p className="text-sm text-muted-foreground">
        Data source: <span className="font-medium text-foreground">Synthetic demo</span>. League:{' '}
        <span className="font-medium text-foreground">Premier League</span> (fixed for this demo).
      </p>

      {catalogQuery.isPending ? (
        <Card className="p-6">
          <p role="status" className="text-sm text-muted-foreground">
            Loading scouting roles…
          </p>
        </Card>
      ) : null}

      {catalogQuery.isError ? (
        <Alert tone="error" className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <p>The scouting roles could not be loaded. No search has been started.</p>
          <Button variant="outline" onClick={() => void catalogQuery.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : null}

      {catalogQuery.data ? <DiscoverWorkspace catalog={catalogQuery.data} /> : null}
    </section>
  );
}

function DiscoverWorkspace({ catalog }: { catalog: CatalogResponse }) {
  const seasonsWithData = catalog.seasons.filter((season) => season.snapshot !== null);
  if (catalog.roles.length === 0 || seasonsWithData.length === 0) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          No scouting season has an active data snapshot and a supported role yet, so no investigation can be started.
        </p>
      </Card>
    );
  }

  const defaultSeason = seasonsWithData[0]?.code ?? '';
  const defaultRole =
    catalog.roles.find((role) => roleAvailability(role, defaultSeason)?.available === true)?.id ??
    catalog.roles[0]?.id ??
    '';

  return (
    <DiscoverForm
      catalog={catalog}
      defaults={{
        season: defaultSeason,
        roleId: defaultRole,
        ageMin: AGE_DEFAULT_MIN,
        ageMax: AGE_DEFAULT_MAX,
        limit: 3,
        brief: '',
      }}
    />
  );
}

interface DiscoverFormProps {
  catalog: CatalogResponse;
  defaults: DiscoverFormValues;
}

function DiscoverForm({ catalog, defaults }: DiscoverFormProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const intentRef = useRef<Intent | null>(null);
  // Set synchronously on the first submit, so a second click before the mutation's pending state renders is ignored.
  const inFlightRef = useRef(false);
  const recentRuns = useRecentRunsQuery();

  const form = useForm<DiscoverFormValues>({
    resolver: zodResolver(discoverFormSchema),
    mode: 'onChange',
    defaultValues: defaults,
  });
  const { errors, isValid } = form.formState;

  const season = form.watch('season');
  const roleId = form.watch('roleId');
  const watchedMin = form.watch('ageMin');
  const watchedMax = form.watch('ageMax');
  const brief = form.watch('brief') ?? '';

  const selectedSeason = catalog.seasons.find((entry) => entry.code === season);
  const snapshot = selectedSeason?.snapshot ?? null;
  const selectedRole = catalog.roles.find((role) => role.id === roleId);
  const availability = roleAvailability(selectedRole, season);
  const runnable = snapshot !== null && availability?.available === true;

  const rangeError = watchedMin > watchedMax ? AGE_RANGE_MESSAGE : undefined;
  const ageMaxError = errors.ageMax?.message ?? rangeError;

  const submit = useMutation({
    mutationFn: ({ payload, startedAt }: { payload: ScoutingRequest; startedAt: number }) =>
      submitScoutingRun(
        payload,
        { post: postScoutingRun, listRecent: () => fetchRecentRuns(20), sleep: wait },
        startedAt,
      ),
    onSettled: () => {
      inFlightRef.current = false;
    },
    onSuccess: ({ runId }) => {
      // The intent is kept on purpose: a repeat of the same request replays this run instead of creating another.
      void queryClient.invalidateQueries({ queryKey: scoutingKeys.runs });
      void navigate({ to: '/scouting/$runId', params: { runId } });
    },
    onError: (error) => {
      // A definite answer (validation, authorization, rate limit) ends the intent, so a later submit gets a new key.
      if (!(error instanceof AmbiguousSubmitError)) intentRef.current = null;
    },
  });

  const onValid = (values: DiscoverFormValues) => {
    // Unavailable roles and seasons never reach the server, whichever control triggered the submit.
    if (inFlightRef.current || snapshot === null || !runnable || locked) return;
    inFlightRef.current = true;
    // One key per intent: the same content reuses the key, so a retry after an ambiguous failure cannot duplicate a run.
    const contentKey = JSON.stringify(buildScoutingRequest(values, snapshot, ''));
    if (intentRef.current === null || intentRef.current.contentKey !== contentKey) {
      const key = crypto.randomUUID();
      const startedAt = Date.now();
      const payload = ScoutingRequestSchema.parse(buildScoutingRequest(values, snapshot, key));
      intentRef.current = { key, startedAt, contentKey, payload };
    }
    const intent = intentRef.current;
    submit.mutate({ payload: intent.payload, startedAt: intent.startedAt });
  };

  // Recovery for an unresolved submission: resends the stored request under its original key. The form is locked
  // while this is unresolved, so the stored request is the one the user last saw.
  const retryUnresolved = () => {
    const intent = intentRef.current;
    if (intent === null || inFlightRef.current || !runnable) return;
    inFlightRef.current = true;
    submit.mutate({ payload: intent.payload, startedAt: intent.startedAt });
  };

  // The shared age hint is read with each input, followed by that input's own error when it has one.
  const ageDescribedBy = (id: string, error: string | undefined) =>
    ['discover-age-hint', error ? `${id}-error` : undefined].filter(Boolean).join(' ');
  const ageHint = `Filter by age, from ${AGE_MIN_BOUND} to ${AGE_MAX_BOUND}. Default ${AGE_DEFAULT_MIN}–${AGE_DEFAULT_MAX}.`;
  const roleName = (id: string) => catalog.roles.find((role) => role.id === id)?.label ?? id;
  // Locked while a submit is in flight, and while an earlier submit is unresolved (the server may have created the run).
  // Changing the brief or settings then would start a second, different investigation.
  const unresolved = submit.error instanceof AmbiguousSubmitError;
  const locked = submit.isPending || unresolved || submit.isSuccess;
  // Once accepted, the form stays disabled while the page navigates to the run.
  const canSubmit = runnable && isValid && !locked;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card className="p-4 md:p-6">
        <form
          noValidate
          aria-describedby="discover-run-note"
          onSubmit={form.handleSubmit(onValid)}
          className="grid gap-5 md:grid-cols-2"
        >
          <Field id="discover-season" label="Season" error={errors.season?.message} hint="Each season uses its own data snapshot.">
            <select
              id="discover-season"
              className={SELECT_CLASS}
              disabled={locked}
              aria-describedby={errors.season ? 'discover-season-hint discover-season-error' : 'discover-season-hint'}
              {...form.register('season')}
            >
              {catalog.seasons.map((entry) => (
                <option key={entry.code} value={entry.code} disabled={entry.snapshot === null}>
                  {entry.label}
                  {entry.snapshot === null ? ' (no data)' : ''}
                </option>
              ))}
            </select>
          </Field>

          <Field id="discover-role" label="Role" error={errors.roleId?.message}>
            <select id="discover-role" className={SELECT_CLASS} disabled={locked} {...form.register('roleId')}>
              {catalog.roles.map((role) => {
                const entry = roleAvailability(role, season);
                return (
                  <option key={role.id} value={role.id} disabled={entry?.available !== true}>
                    {role.label}
                    {entry?.available === true ? '' : ' (unavailable)'}
                  </option>
                );
              })}
            </select>
            <p id="discover-role-status" role="status" className="text-xs leading-[18px] text-muted-foreground">
              {availability?.available === true
                ? 'Available for this season.'
                : (availability?.reason ?? 'This role is not available for the selected season.')}
            </p>
          </Field>

          <fieldset className="flex flex-col gap-1.5 md:col-span-2">
            <legend className="text-sm font-medium leading-5 text-foreground">Age range</legend>
            <div className="grid max-w-md grid-cols-2 gap-4">
              <Field id="discover-age-min" label="From" error={errors.ageMin?.message}>
                <Input
                  id="discover-age-min"
                  type="number"
                  inputMode="numeric"
                  min={AGE_MIN_BOUND}
                  max={AGE_MAX_BOUND}
                  disabled={locked}
                  aria-invalid={errors.ageMin ? true : undefined}
                  aria-describedby={ageDescribedBy('discover-age-min', errors.ageMin?.message)}
                  {...form.register('ageMin', { valueAsNumber: true })}
                />
              </Field>
              <Field id="discover-age-max" label="To" error={ageMaxError}>
                <Input
                  id="discover-age-max"
                  type="number"
                  inputMode="numeric"
                  min={AGE_MIN_BOUND}
                  max={AGE_MAX_BOUND}
                  disabled={locked}
                  aria-invalid={ageMaxError ? true : undefined}
                  aria-describedby={ageDescribedBy('discover-age-max', ageMaxError)}
                  {...form.register('ageMax', { valueAsNumber: true })}
                />
              </Field>
            </div>
            <p id="discover-age-hint" className="text-xs leading-[18px] text-muted-foreground">
              {ageHint}
            </p>
          </fieldset>

          <Field id="discover-limit" label="Candidates to return" error={errors.limit?.message}>
            <select id="discover-limit" className={SELECT_CLASS} disabled={locked} {...form.register('limit', { valueAsNumber: true })}>
              {catalog.candidateLimits.map((value) => (
                <option key={value} value={value}>
                  Up to {value}
                </option>
              ))}
            </select>
          </Field>

          <Field
            id="discover-brief"
            label="Scouting brief"
            className="md:col-span-2"
            error={errors.brief?.message}
            hint={`${brief.trim().length} of ${catalog.briefBounds.max} characters; at least ${catalog.briefBounds.min}. The brief guides the AI assessment and methodology lookup. It does not change the engine ranking, which uses the role metrics, age and minutes.`}
          >
            <textarea
              id="discover-brief"
              className={TEXTAREA_CLASS}
              disabled={locked}
              aria-invalid={errors.brief ? true : undefined}
              aria-describedby={errors.brief ? 'discover-brief-hint discover-brief-error' : 'discover-brief-hint'}
              placeholder="For example: a creative inside forward who finds space between the lines and progresses play through the half-spaces."
              {...form.register('brief')}
            />
          </Field>

          <div className="flex flex-col gap-2 border-t border-border pt-5 md:col-span-2 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground">
                Evaluated as of <span className="font-medium text-foreground">{formatDate(snapshot?.dataAsOf)}</span>
                {snapshot ? ' on synthetic demo data.' : '. This season has no active data.'}
              </p>
              <p id="discover-run-note" className="text-xs text-muted-foreground">
                {runnable
                  ? 'Starting an investigation runs the scouting engine, then an AI assessment that calls a model.'
                  : 'Choose an available season and role to start an investigation.'}
              </p>
            </div>
            <Button type="submit" size="lg" disabled={!canSubmit} aria-busy={submit.isPending || undefined}>
              {submit.isPending ? 'Starting investigation…' : 'Run scouting'}
            </Button>
          </div>

          {submit.isError ? (
            <div className="md:col-span-2">
              <Alert tone="error" className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-col gap-1">
                  <p>{submitErrorMessage(submit.error)}</p>
                  {unresolved ? (
                    <p className="text-xs">
                      The fields are locked until this is resolved, so a second investigation is not started by accident.
                    </p>
                  ) : null}
                </div>
                {unresolved ? (
                  <Button onClick={retryUnresolved} disabled={!runnable} className="shrink-0">
                    Check and retry this investigation
                  </Button>
                ) : null}
              </Alert>
            </div>
          ) : null}
        </form>
      </Card>

      <aside aria-labelledby="discover-aside-heading" className="flex flex-col gap-6">
        <Card className="flex flex-col gap-3 p-4">
          <h2 id="discover-aside-heading" className="text-base font-semibold">
            {selectedRole?.label ?? 'Role'}
          </h2>
          {selectedRole ? (
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Positions the role uses</dt>
                <dd>
                  {selectedRole.allowedPositions.join(', ')}
                  <span className="block text-xs text-muted-foreground">
                    Set by the role definition. There is no separate position-group filter.
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Minimum minutes</dt>
                <dd>{selectedRole.minimumMinutes.toLocaleString('en-GB')}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Comparable players needed per metric</dt>
                <dd>{selectedRole.minimumPeerCount.toLocaleString('en-GB')}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Measured on</dt>
                <dd>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {selectedRole.metrics.map((metric) => (
                      <li key={metric.key}>
                        {metric.label}{' '}
                        <span className="text-muted-foreground">
                          ({metric.direction === 'lower' ? 'lower is better' : 'higher is better'})
                        </span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
          ) : null}
        </Card>

        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-base font-semibold">Recent investigations</h2>
          {recentRuns.isPending ? <p className="text-sm text-muted-foreground">Loading recent investigations…</p> : null}
          {recentRuns.isError ? (
            <p className="text-sm text-muted-foreground">Recent investigations could not be loaded.</p>
          ) : null}
          {recentRuns.data && recentRuns.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No investigations yet. Your runs will appear here.</p>
          ) : null}
          {recentRuns.data && recentRuns.data.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border">
              {recentRuns.data.slice(0, 5).map((run: RunSummary) => (
                <li key={run.runId} className="py-2">
                  <Link
                    to="/scouting/$runId"
                    params={{ runId: run.runId }}
                    className="block rounded-sm text-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="font-medium">{run.roleId === null ? 'Position discovery' : roleName(run.roleId)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatSeasonCode(run.season)} · {formatDate(run.createdAt)} · {RUN_STATUS_LABEL[run.runStatus]}
                      {run.scoutingOutcome ? ` · ${outcomeLabel(run.scoutingOutcome)}` : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </aside>
    </div>
  );
}
