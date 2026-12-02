import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { SESSION_QUERY_KEY } from '../../features/auth/session';

/**
 * Shown when a route cannot load its data, for example when the session cannot be confirmed. It offers a retry and
 * never reports the failure as "signed out", so the user is not sent to sign in again by mistake.
 */
export function RouteError({ message }: { message: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();

  async function retry() {
    await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    await router.invalidate();
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <Alert tone="error">{message}</Alert>
      <div>
        <Button variant="outline" onClick={() => void retry()}>
          Try again
        </Button>
      </div>
    </div>
  );
}
