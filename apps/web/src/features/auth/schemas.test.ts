import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema } from './schemas';

const valid = { name: 'Test User', email: 'user@example.test', password: 'correct-horse-battery' };

describe('registerSchema', () => {
  it('accepts a valid account', () => {
    expect(registerSchema.safeParse(valid).success).toBe(true);
  });

  it('requires at least 12 password characters', () => {
    expect(registerSchema.safeParse({ ...valid, password: 'x'.repeat(11) }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, password: 'x'.repeat(12) }).success).toBe(true);
  });

  it('caps the password at 128 characters', () => {
    expect(registerSchema.safeParse({ ...valid, password: 'x'.repeat(128) }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, password: 'x'.repeat(129) }).success).toBe(false);
  });

  it('caps the display name at 80 characters and rejects a blank name', () => {
    expect(registerSchema.safeParse({ ...valid, name: 'n'.repeat(80) }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, name: 'n'.repeat(81) }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, name: '   ' }).success).toBe(false);
  });

  it('rejects a malformed email', () => {
    expect(registerSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('does not impose the sign-up password policy on sign-in', () => {
    expect(loginSchema.safeParse({ email: 'user@example.test', password: 'short' }).success).toBe(true);
  });

  it('requires a password value', () => {
    expect(loginSchema.safeParse({ email: 'user@example.test', password: '' }).success).toBe(false);
  });
});
