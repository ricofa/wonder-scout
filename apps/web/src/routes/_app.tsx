import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { RouteError } from '../components/shared/RouteError';
import { AppShell } from '../components/layout/AppShell';
import { loadSession } from '../features/auth/session';

/**
 * Protected layout. Every route under it requires a confirmed session. Signed-out visitors go to /login. A failed
 * session check shows a retryable error instead of signing the user out.
 */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context }) => {
    const user = await loadSession(context.queryClient);
    if (!user) throw redirect({ to: '/login' });
  },
  errorComponent: ({ error }) => (
    <RouteError message={error instanceof Error ? error.message : 'Something went wrong. Try again.'} />
  ),
  component: AppLayout,
});

function AppLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
