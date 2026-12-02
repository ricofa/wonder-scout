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
import { PASSWORD_MIN_LENGTH, type RegisterValues, registerSchema } from './schemas';
import { SESSION_QUERY_KEY, toSessionUser } from './session';

export function RegisterForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const passwordHint = `At least ${PASSWORD_MIN_LENGTH} characters.`;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    // Sign-up auto-signs-in on the server (autoSignIn), so a successful call yields the session user.
    let result: Awaited<ReturnType<typeof authClient.signUp.email>>;
    try {
      result = await authClient.signUp.email({ name: values.name, email: values.email, password: values.password });
    } catch {
      // Network failure: the client throws rather than returning an error.
      setFormError(authFailureMessage(undefined, 'sign-up'));
      return;
    }
    const user = result.data?.user;
    if (result.error || !user) {
      setFormError(authFailureMessage(result.error, 'sign-up'));
      return;
    }
    queryClient.clear();
    queryClient.setQueryData(SESSION_QUERY_KEY, toSessionUser(user));
    await navigate({ to: '/discover', replace: true });
  });

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Field id="register-name" label="Name" error={errors.name?.message}>
        <Input
          id="register-name"
          autoComplete="name"
          {...fieldAria('register-name', { error: errors.name?.message })}
          {...form.register('name')}
        />
      </Field>
      <Field id="register-email" label="Email" error={errors.email?.message}>
        <Input
          id="register-email"
          type="email"
          autoComplete="email"
          {...fieldAria('register-email', { error: errors.email?.message })}
          {...form.register('email')}
        />
      </Field>
      <Field id="register-password" label="Password" hint={passwordHint} error={errors.password?.message}>
        <PasswordInput
          id="register-password"
          autoComplete="new-password"
          {...fieldAria('register-password', { hint: passwordHint, error: errors.password?.message })}
          {...form.register('password')}
        />
      </Field>
      <Button type="submit" size="lg" className="mt-2 w-full" disabled={isSubmitting}>
        {isSubmitting ? 'Creating account…' : 'Create account'}
      </Button>
    </form>
  );
}
