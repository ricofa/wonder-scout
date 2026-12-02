import { createFileRoute } from '@tanstack/react-router';
import { UnavailablePage } from '../../../components/shared/UnavailablePage';

export const Route = createFileRoute('/_app/players/$playerId')({
  component: () => (
    <UnavailablePage title="Player dossier" description="Player dossiers are not available in this release." />
  ),
});
