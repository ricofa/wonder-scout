import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Field, fieldAria } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { PasswordInput } from '../../components/ui/password-input';
import { authClient } from '../../lib/auth-client';
import { authFailureMessage } from './auth-errors';
import { SESSION_QUERY_KEY, toSessionUser } from './session';
import { type LoginValues, loginSchema } from './schemas';

export function LoginForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    let result: Awaited<ReturnType<typeof authClient.signIn.email>>;
    try {
      result = await authClient.signIn.email({ email: values.email, password: values.password });
    } catch {
      // Network failure: the client throws rather than returning an error. Never reported as invalid credentials.
      setFormError(authFailureMessage(undefined, 'sign-in'));
      return;
    }
    const user = result.data?.user;
    if (result.error || !user) {
      setFormError(authFailureMessage(result.error, 'sign-in'));
      return;
    }
    // A different account must never see cached data from the previous one.
    queryClient.clear();
    queryClient.setQueryData(SESSION_QUERY_KEY, toSessionUser(user));
    await navigate({ to: '/discover', replace: true });
  });

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {formError ? <Alert tone="error" id="login-form-error">{formError}</Alert> : null}
      <Field id="login-email" label="Email" error={errors.email?.message}>
        <Input
          id="login-email"
          type="email"
          autoComplete="email"
          {...fieldAria('login-email', { error: errors.email?.message })}
          {...form.register('email')}
        />
      </Field>
      <Field id="login-password" label="Password" error={errors.password?.message}>
        <PasswordInput
          id="login-password"
          autoComplete="current-password"
          {...fieldAria('login-password', { error: errors.password?.message })}
          {...form.register('password')}
        />
      </Field>
      <Button type="submit" size="lg" className="mt-2 w-full" disabled={isSubmitting}>
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
