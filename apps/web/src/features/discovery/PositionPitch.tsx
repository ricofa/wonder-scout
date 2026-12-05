import { type NinePositionFamily, NINE_POSITION_FAMILIES } from '@wonderscout/shared';
import { cn } from '../../lib/utils';

export const FAMILY_LABEL: Record<NinePositionFamily, string> = {
  GK: 'Goalkeeper',
  CB: 'Centre-back',
  FB: 'Full-back',
  DMF: 'Defensive midfielder',
  CMF: 'Central midfielder',
  AMF: 'Attacking midfielder',
  RWF: 'Right winger',
  LWF: 'Left winger',
  FW: 'Forward',
};

/** Where each family sits on the pitch, in percent of the box. Full-backs are drawn on both flanks, one control. */
const SPOT: Record<NinePositionFamily, { x: number; y: number }> = {
  FW: { x: 50, y: 11 },
  LWF: { x: 17, y: 25 },
  AMF: { x: 50, y: 34 },
  RWF: { x: 83, y: 25 },
  CMF: { x: 50, y: 53 },
  DMF: { x: 50, y: 69 },
  FB: { x: 15, y: 82 },
  CB: { x: 50, y: 84 },
  GK: { x: 50, y: 95 },
};

/**
 * Compact pitch selector for the nine position families. Each spot is a toggle button (aria-pressed), so it works with
 * the keyboard and a screen reader; the chips under the pitch repeat the selection in words.
 */
export function PositionPitch({
  selected,
  onToggle,
}: {
  selected: readonly NinePositionFamily[];
  onToggle: (family: NinePositionFamily) => void;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div role="group" aria-label="Pitch positions" className="relative aspect-[3/4] w-[220px] max-w-full shrink-0 select-none rounded-md border border-border bg-[#0d3b2a]/80">
        <svg aria-hidden="true" viewBox="0 0 300 400" className="absolute inset-0 h-full w-full text-emerald-300/25" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="12" y="12" width="276" height="376" rx="4" />
          <line x1="12" y1="200" x2="288" y2="200" />
          <circle cx="150" cy="200" r="36" />
          <rect x="70" y="12" width="160" height="58" />
          <rect x="70" y="330" width="160" height="58" />
        </svg>
        {NINE_POSITION_FAMILIES.map((family) => {
          const active = selected.includes(family);
          const spot = SPOT[family];
          const isFullBackSecondary = family === 'FB';
          return (
            <button
              key={family}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(family)}
              style={{ left: `${spot.x}%`, top: `${spot.y}%` }}
              className={cn(
                'absolute h-7 min-w-9 -translate-x-1/2 -translate-y-1/2 rounded-full px-2 text-[11px] font-semibold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'border border-emerald-200/40 bg-background/80 text-emerald-100 hover:border-primary hover:text-foreground',
              )}
            >
              {family}
              <span className="sr-only"> {FAMILY_LABEL[family]}</span>
            </button>
          );
        })}
        {/* Second full-back spot on the right flank, mirroring the left one; it toggles the same family. */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => onToggle('FB')}
          style={{ left: '85%', top: '82%' }}
          className={cn(
            'absolute h-7 min-w-9 -translate-x-1/2 -translate-y-1/2 rounded-full px-2 text-[11px] font-semibold tracking-wide',
            selected.includes('FB') ? 'bg-primary text-primary-foreground' : 'border border-emerald-200/40 bg-background/80 text-emerald-100',
          )}
        >
          FB
        </button>
      </div>

      <ul aria-label="Selected positions" className="flex min-w-0 flex-1 flex-wrap content-start gap-2 text-sm">
        {selected.length === 0 ? (
          <li className="text-muted-foreground">Choose one or more positions on the pitch.</li>
        ) : (
          NINE_POSITION_FAMILIES.filter((f) => selected.includes(f)).map((family) => (
            <li key={family} className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-foreground">
              {FAMILY_LABEL[family]} <span className="text-muted-foreground">({family})</span>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
