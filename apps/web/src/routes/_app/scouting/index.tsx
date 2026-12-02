import { createFileRoute } from '@tanstack/react-router';
import { UnavailablePage } from '../../../components/shared/UnavailablePage';

export const Route = createFileRoute('/_app/scouting/')({
  component: () => (
    <UnavailablePage title="Scouting runs" description="Scouting run history is not available in this release." />
  ),
});
