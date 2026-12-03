import { createFileRoute } from '@tanstack/react-router';
import { ComparePage } from '../../features/compare/ComparePage';
import { parseCompareSearch } from '../../features/compare/compare-model';

export const Route = createFileRoute('/_app/compare')({
  // Search is normalised here: invalid ids are dropped, duplicates removed, and at most three are kept.
  validateSearch: (search: Record<string, unknown>) => {
    const parsed = parseCompareSearch(search);
    return { runId: parsed.runId, players: parsed.players.join(',') };
  },
  component: CompareRoute,
});

function CompareRoute() {
  const search = Route.useSearch();
  const playerIds = search.players === '' ? [] : search.players.split(',');
  return <ComparePage runId={search.runId} playerIds={playerIds} />;
}
