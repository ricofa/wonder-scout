import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';
import { RouteError } from '../components/shared/RouteError';
import { UnavailablePage } from '../components/shared/UnavailablePage';

export interface RouterContext {
  queryClient: QueryClient;
}

function RootLayout() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <Outlet />
    </>
  );
}

function NotFound() {
  return (
    <div className="mx-auto max-w-3xl p-6">
      <UnavailablePage title="Page not found" description="The page you requested does not exist." />
      <p className="mt-4 text-sm text-muted-foreground">
        <Link to="/discover" className="text-foreground underline underline-offset-4">
          Go to Discover
        </Link>
      </p>
    </div>
  );
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFound,
  // Safety net for unexpected errors. Known auth failures are handled inside the routes themselves.
  errorComponent: () => <RouteError message="Something went wrong. Try again." />,
});
