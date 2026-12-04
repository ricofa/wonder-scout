import { useMutation } from '@tanstack/react-query';
import type { DeepScoutResult } from '@wonderscout/shared';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { ApiError } from '../../lib/api';
import { requestDeepScout } from '../scouting/scouting-api';

const REFUSAL_TEXT: Record<NonNullable<DeepScoutResult['refusalReason']>, string> = {
  synthetic_player: 'Web research is not available for synthetic demo players.',
  gate_b_blocked: 'Web research is not yet permitted for real player data.',
  credit_limit: 'The daily web research limit has been reached. Try again tomorrow.',
};

const STATUS_TEXT: Record<DeepScoutResult['status'], string> = {
  completed: 'Notes were written from the sources below.',
  insufficient_evidence: 'The sources did not clearly describe this player, so no notes were written.',
  refused: 'Web research was not run.',
  unavailable: 'Web research is currently unavailable.',
  failed: 'Web research failed. Nothing was saved.',
};

function errorText(error: unknown): string {
  if (error instanceof ApiError && error.code === 'deep_scout_disabled') {
    return 'Web research is not enabled on this server.';
  }
  return 'Web research could not be completed. Try again later.';
}

/**
 * On-demand web research for one player. It is labelled as web-sourced AI text. The button is the only trigger, so it
 * never runs on page load. It never edits the stored assessment, the fit score, the ranking or the run evidence.
 */
export function DeepScoutPanel({ runId, playerId }: { runId: string; playerId: string }) {
  const research = useMutation({
    mutationFn: () => requestDeepScout(runId, playerId),
  });
  const result = research.data;

  return (
    <section aria-labelledby="dossier-web-research">
      <Card className="flex flex-col gap-3 p-4 md:p-6">
        <div>
          <h2 id="dossier-web-research" className="text-lg font-semibold">
            Web research
          </h2>
          <p className="text-sm text-muted-foreground">
            Optional. Searches the web for this player (three searches at most) and writes cited notes. Labelled as web-sourced
            AI text. It does not change the fit score, the ranking or the stored assessment.
          </p>
        </div>
        <div>
          <Button variant="outline" onClick={() => research.mutate()} disabled={research.isPending}>
            {research.isPending ? 'Researching…' : 'Research on the web'}
          </Button>
        </div>

        {research.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorText(research.error)}
          </p>
        ) : null}

        {result !== undefined ? (
          <div className="flex flex-col gap-3" aria-live="polite">
            <p className="text-sm font-medium">{STATUS_TEXT[result.status]}</p>
            {result.refusalReason !== null ? (
              <p className="text-sm text-muted-foreground">{REFUSAL_TEXT[result.refusalReason]}</p>
            ) : null}
            {result.observations.length > 0 ? (
              <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
                {result.observations.map((o, i) => (
                  <li key={i}>
                    {o.text} <span className="text-muted-foreground">[{o.sourceIds.join(', ')}]</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {result.sources.length > 0 ? (
              <div>
                <h3 className="text-sm font-medium">Sources</h3>
                <ol className="flex flex-col gap-1 pl-5 text-sm">
                  {result.sources.map((s) => (
                    <li key={s.id}>
                      <span className="text-muted-foreground">{s.id}</span>{' '}
                      <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline">
                        {s.title}
                      </a>
                      {s.publishedDate !== null ? <span className="text-muted-foreground"> · {s.publishedDate}</span> : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            <div>
              <h3 className="text-sm font-medium">Limitations</h3>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                {result.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </Card>
    </section>
  );
}
