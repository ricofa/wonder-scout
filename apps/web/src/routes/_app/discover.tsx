import { createFileRoute } from '@tanstack/react-router';
import { DiscoverPanel } from '../../features/discover/DiscoverPanel';
import { DiscoveryPanel } from '../../features/discovery/DiscoveryPanel';

export const Route = createFileRoute('/_app/discover')({
  component: DiscoverPage,
});

function DiscoverPage() {
  return (
    <>
      <DiscoverPanel />
      <DiscoveryPanel />
    </>
  );
}
