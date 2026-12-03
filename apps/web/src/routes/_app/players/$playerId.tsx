import { createFileRoute, Link } from '@tanstack/react-router';
import { PlayerDossierPage } from '../../../features/dossier/PlayerDossierPage';
import { parseRunId } from '../../../features/compare/compare-model';
import { Alert } from '../../../components/ui/alert';

export const Route = createFileRoute('/_app/players/$playerId')({
  // The dossier is contextual: it needs the run it belongs to, so the player is never shown without that context.
  validateSearch: (search: Record<string, unknown>) => ({ runId: parseRunId(search['runId']) }),
  component: DossierRoute,
});

function DossierRoute() {
  const { playerId } = Route.useParams();
  const { runId } = Route.useSearch();
  if (runId === undefined) {
    return (
      <section className="mx-auto flex max-w-6xl flex-col gap-4">
        <h1 className="text-[1.75rem] font-semibold leading-9">Player dossier</h1>
        <Alert tone="info">
          <p>Open a dossier from a shortlist so the investigation it belongs to is known.</p>
        </Alert>
        <Link to="/discover" className="text-sm font-medium underline-offset-4 hover:underline">
          Go to Discover
        </Link>
      </section>
    );
  }
  return <PlayerDossierPage key={`${runId}-${playerId}`} runId={runId} playerId={playerId} />;
}
