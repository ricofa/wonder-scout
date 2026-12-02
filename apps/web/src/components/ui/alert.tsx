import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

type AlertTone = 'error' | 'info';

const TONE_CLASSES: Record<AlertTone, string> = {
  error: 'border-error/50 bg-error/10 text-foreground',
  info: 'border-info/50 bg-info/10 text-foreground',
};

interface AlertProps extends ComponentProps<'div'> {
  tone: AlertTone;
}

/** Error alerts use role="alert" (announced at once). Informational notes use role="note". */
export function Alert({ tone, className, ...props }: AlertProps) {
  const role = tone === 'error' ? 'alert' : 'note';
  return (
    <div role={role} className={cn('rounded-lg border px-4 py-3 text-sm leading-[22px]', TONE_CLASSES[tone], className)} {...props} />
  );
}
