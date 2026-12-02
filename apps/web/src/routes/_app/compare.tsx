import { createFileRoute } from '@tanstack/react-router';
import { UnavailablePage } from '../../components/shared/UnavailablePage';

export const Route = createFileRoute('/_app/compare')({
  component: () => <UnavailablePage title="Compare" description="Player comparison is not available in this release." />,
});
