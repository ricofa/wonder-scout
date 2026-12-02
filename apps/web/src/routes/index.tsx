import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/` has no page of its own. The Discover guard decides between Discover and sign-in. */
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    throw redirect({ to: '/discover' });
  },
});
