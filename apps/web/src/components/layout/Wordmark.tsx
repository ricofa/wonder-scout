import { Link } from '@tanstack/react-router';

/** Brand mark. Links to Discover, the default authenticated route; the guard sends signed-out visitors to /login. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/discover" className="inline-flex items-center gap-2 rounded-md text-foreground no-underline">
      <span
        aria-hidden="true"
        className="inline-flex size-7 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground"
      >
        W
      </span>
      <span className={compact ? 'sr-only' : 'text-sm font-semibold tracking-tight'}>WonderScout</span>
    </Link>
  );
}
