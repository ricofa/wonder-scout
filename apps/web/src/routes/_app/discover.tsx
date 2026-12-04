import { createFileRoute } from '@tanstack/react-router';
import { DiscoverPanel } from '../../features/discover/DiscoverPanel';
import { DiscoveryPanel } from '../../features/discovery/DiscoveryPanel';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';

export const Route = createFileRoute('/_app/discover')({
  component: DiscoverPage,
});

/**
 * Two discovery modes. Position discovery is the default and uses real provider data when it is available.
 * Tactical scouting is the legacy role-scoring mode and stays synthetic-only. Inactive tabs are unmounted, so the
 * tactical catalog and its requests run only when that tab is opened.
 */
function DiscoverPage() {
  return (
    <section aria-labelledby="discover-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 id="discover-heading" className="text-[1.75rem] font-semibold leading-9 tracking-tight">
          Discover talent.
        </h1>
        <p className="mt-1 text-sm leading-[22px] text-muted-foreground">
          Find players by position, or run the legacy tactical scouting mode on synthetic demo data.
        </p>
      </div>

      <Tabs defaultValue="position">
        <TabsList aria-label="Discovery mode" className="flex w-full sm:inline-flex sm:w-auto">
          <TabsTrigger value="position" className="flex-1 sm:flex-none">
            Position discovery
          </TabsTrigger>
          <TabsTrigger value="tactical" className="flex-1 sm:flex-none">
            Tactical scouting (synthetic demo)
          </TabsTrigger>
        </TabsList>
        <TabsContent value="position">
          <DiscoveryPanel />
        </TabsContent>
        <TabsContent value="tactical">
          <DiscoverPanel />
        </TabsContent>
      </Tabs>
    </section>
  );
}
