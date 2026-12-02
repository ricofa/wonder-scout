import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { AuthLayout } from '../features/auth/AuthLayout';
import { loadSession } from '../features/auth/session';
import { RegisterForm } from '../features/auth/RegisterForm';

export const Route = createFileRoute('/register')({
  beforeLoad: async ({ context }) => {
    // If the session cannot be confirmed, show the form anyway; sign-up reports the failure if it persists.
    const user = await loadSession(context.queryClient).catch(() => null);
    if (user) throw redirect({ to: '/discover' });
  },
  component: RegisterPage,
});

function RegisterPage() {
  return (
    <AuthLayout
      title="Create your account"
      description="You will be signed in as soon as the account is created."
      footer={
        <p>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            Sign in
          </Link>
        </p>
      }
    >
      <RegisterForm />
    </AuthLayout>
  );
}
