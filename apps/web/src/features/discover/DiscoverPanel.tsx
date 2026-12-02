import { zodResolver } from '@hookform/resolvers/zod';
import { Info } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { cn } from '../../lib/utils';
import {
  AGE_DEFAULT_MAX,
  AGE_DEFAULT_MIN,
  AGE_RANGE_MESSAGE,
  AGE_MAX_BOUND,
  AGE_MIN_BOUND,
  type DiscoverValues,
  discoverSchema,
  POSITION_GROUPS,
  SEASONS,
} from './discover-schema';

const SELECT_CLASS =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Discover shell for Prompt 17. The filters validate on the client, but nothing is submitted: scouting runs,
 * polling, and assessment rendering arrive in a later prompt. Every value shown here is a control, not a result.
 */
export function DiscoverPanel() {
  const form = useForm<DiscoverValues>({
    resolver: zodResolver(discoverSchema),
    mode: 'onChange',
    defaultValues: { season: '2025-26', ageMin: AGE_DEFAULT_MIN, ageMax: AGE_DEFAULT_MAX },
  });
  const { errors } = form.formState;
  // The min ≤ max rule spans two fields. Derive it from the watched values so it shows immediately on either input;
  // the Zod schema still enforces the same rule.
  const watchedMin = form.watch('ageMin');
  const watchedMax = form.watch('ageMax');
  const rangeError = watchedMin > watchedMax ? AGE_RANGE_MESSAGE : undefined;
  const ageMaxError = errors.ageMax?.message ?? rangeError;
  const ageHint = `Filter by age, from ${AGE_MIN_BOUND} to ${AGE_MAX_BOUND}. Default ${AGE_DEFAULT_MIN}–${AGE_DEFAULT_MAX}.`;
  // Both age inputs share the visible hint above them, plus their own error text when invalid.
  const ageDescribedBy = (id: string, error: string | undefined) =>
    [`discover-age-hint`, error ? `${id}-error` : undefined].filter(Boolean).join(' ');

  return (
    <section aria-labelledby="discover-heading" className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 id="discover-heading" className="text-[1.75rem] font-semibold leading-9 tracking-tight">
          Discover talent.
        </h1>
        <p className="mt-1 text-sm leading-[22px] text-muted-foreground">
          Choose the filters for a scouting search. Results will appear here in a later release.
        </p>
      </div>

      <Alert tone="info" className="flex items-start gap-3">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
        <p>
          <strong className="font-semibold">Synthetic demo data — not real player statistics.</strong>{' '}
          Every player and figure in WonderScout's demo is generated for testing.
        </p>
      </Alert>

      <Card className="p-4 md:p-6">
        <form noValidate onSubmit={(event) => event.preventDefault()} className="grid gap-5 md:grid-cols-2">
          <Field id="discover-league" label="League">
            <Input id="discover-league" value="Premier League" readOnly disabled aria-describedby="discover-league-hint" />
            <p id="discover-league-hint" className="text-xs leading-[18px] text-muted-foreground">
              Fixed for this release.
            </p>
          </Field>

          <Field id="discover-season" label="Season" error={errors.season?.message}>
            <select id="discover-season" className={SELECT_CLASS} {...form.register('season')}>
              {SEASONS.map((season) => (
                <option key={season.value} value={season.value}>
                  {season.label}
                </option>
              ))}
            </select>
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

          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium leading-5 text-foreground">Position group</legend>
            <div role="group" className="flex flex-wrap gap-2">
              {POSITION_GROUPS.map((position) => (
                <label
                  key={position}
                  className={cn(
                    'inline-flex h-10 cursor-pointer items-center rounded-md border border-border px-3 text-sm font-medium text-foreground',
                    'has-[:checked]:border-primary has-[:checked]:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                  )}
                >
                  <input type="radio" value={position} className="sr-only" {...form.register('position')} />
                  {position}
                </label>
              ))}
            </div>
          </fieldset>

          <Field id="discover-role" label="Role" hint="The role catalog is not available yet.">
            <select id="discover-role" className={SELECT_CLASS} disabled aria-describedby="discover-role-hint">
              <option>Role catalog not available</option>
            </select>
          </Field>

          <div className="flex flex-col gap-2 border-t border-border pt-5 md:col-span-2 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">Scouting is not available in this release. No request is sent.</p>
            <Button
              type="button"
              size="lg"
              disabled
              aria-describedby="discover-run-note"
              className="cursor-not-allowed border border-border bg-muted text-muted-foreground hover:bg-muted disabled:opacity-100"
            >
              Run scouting
            </Button>
            <span id="discover-run-note" className="sr-only">
              Disabled until scouting runs are released.
            </span>
          </div>
        </form>
      </Card>
    </section>
  );
}
