import { createFileRoute } from '@tanstack/react-router';
import { UnavailablePage } from '../../../components/shared/UnavailablePage';

export const Route = createFileRoute('/_app/scouting/$runId')({
  component: () => (
    <UnavailablePage title="Scouting run" description="Scouting run details are not available in this release." />
  ),
});
