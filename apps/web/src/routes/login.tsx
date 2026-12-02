import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { AuthLayout } from '../features/auth/AuthLayout';
import { LoginForm } from '../features/auth/LoginForm';
import { loadSession } from '../features/auth/session';

export const Route = createFileRoute('/login')({
  beforeLoad: async ({ context }) => {
    // Already signed in: the sign-in page is never shown again.
    // If the session cannot be confirmed, show the form anyway; sign-in reports the failure if it persists.
    const user = await loadSession(context.queryClient).catch(() => null);
    if (user) throw redirect({ to: '/discover' });
  },
  component: LoginPage,
});

function LoginPage() {
  return (
    <AuthLayout
      title="Sign in"
      description="Sign in to WonderScout with your email and password."
      footer={
        <p>
          New to WonderScout?{' '}
          <Link to="/register" className="font-medium text-foreground underline underline-offset-4">
            Create an account
          </Link>
        </p>
      }
    >
      <LoginForm />
    </AuthLayout>
  );
}
