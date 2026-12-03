import { SECTION_LABELS } from '../../lib/nav';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Readable stand-in for an id segment, by the section it belongs to. The page heading carries the real name. */
const ID_LABELS: Readonly<Record<string, string>> = {
  scouting: 'Investigation',
  players: 'Player',
};

/** Breadcrumb trail derived from the URL. Plain text only: no ancestor link points at a route that is not built. */
export function Breadcrumbs({ pathname }: { pathname: string }) {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;
  const labels = segments.map((segment, index) => {
    if (UUID.test(segment)) return ID_LABELS[segments[index - 1] ?? ''] ?? 'Details';
    return SECTION_LABELS[segment] ?? segment;
  });

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        {labels.map((label, index) => {
          const current = index === labels.length - 1;
          return (
            <li key={`${index}-${label}`} className="flex min-w-0 items-center gap-2">
              {index > 0 ? <span aria-hidden="true">/</span> : null}
              <span
                aria-current={current ? 'page' : undefined}
                className={current ? 'truncate font-medium text-foreground' : 'truncate'}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
