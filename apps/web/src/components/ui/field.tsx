import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/** Ids used to connect a control to its hint and error text, so screen readers announce both. */
export function describedBy(id: string, parts: { hint?: string | undefined; error?: string | undefined }): string | undefined {
  const ids: string[] = [];
  if (parts.hint) ids.push(`${id}-hint`);
  if (parts.error) ids.push(`${id}-error`);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

/**
 * Accessibility attributes for a control inside a Field. Invalid state and description links come from one place,
 * so every form reports errors the same way.
 */
export function fieldAria(id: string, parts: { hint?: string | undefined; error?: string | undefined }) {
  return {
    'aria-invalid': parts.error ? (true as const) : undefined,
    'aria-describedby': describedBy(id, parts),
  };
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  className?: string;
  children: ReactNode;
}

export function Field({ id, label, hint, error, className, children }: FieldProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium leading-5 text-foreground">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs leading-[18px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs leading-[18px] text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
