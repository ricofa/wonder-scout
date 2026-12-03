import { createFileRoute } from '@tanstack/react-router';
import { MAX_COMPARE, parsePlayerIds } from '../../../features/compare/compare-model';
import { RunShortlistPage } from '../../../features/scouting/RunShortlistPage';

export const Route = createFileRoute('/_app/scouting/$runId')({
  // Compare selection lives in the URL, so it survives reload and can be shared. Invalid entries are dropped.
  validateSearch: (search: Record<string, unknown>): { selected?: string } => {
    const ids = parsePlayerIds(search['selected']).slice(0, MAX_COMPARE);
    return ids.length === 0 ? {} : { selected: ids.join(',') };
  },
  component: ScoutingRunRoute,
});

function ScoutingRunRoute() {
  const { runId } = Route.useParams();
  const { selected } = Route.useSearch();
  const navigate = Route.useNavigate();
  const selectedIds = selected === undefined ? [] : selected.split(',');
  return (
    <RunShortlistPage
      key={runId}
      runId={runId}
      selectedIds={selectedIds}
      onSelectedChange={(ids) =>
        void navigate({ search: ids.length === 0 ? {} : { selected: ids.join(',') }, replace: true })
      }
    />
  );
}
