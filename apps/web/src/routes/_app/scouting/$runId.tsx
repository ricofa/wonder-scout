import { createFileRoute } from '@tanstack/react-router';
import { RunShortlistPage } from '../../../features/scouting/RunShortlistPage';

export const Route = createFileRoute('/_app/scouting/$runId')({
  component: ScoutingRunRoute,
});

function ScoutingRunRoute() {
  const { runId } = Route.useParams();
  return <RunShortlistPage key={runId} runId={runId} />;
}
