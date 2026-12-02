import { createFileRoute } from '@tanstack/react-router';
import { UnavailablePage } from '../../components/shared/UnavailablePage';

export const Route = createFileRoute('/_app/watchlist')({
  component: () => <UnavailablePage title="Watchlist" description="The watchlist is not available in this release." />,
});
