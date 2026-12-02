import { Link } from '@tanstack/react-router';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NAV_ITEMS, type NavItem } from '../../lib/nav';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import { Wordmark } from './Wordmark';

/**
 * auto: 64px at 768-1023px, 240px at 1024px and up. expanded: 240px. collapsed: 64px.
 * Labels stay in the accessibility tree when hidden (sr-only), so icon-only links keep their names.
 */
export type SidebarMode = 'auto' | 'expanded' | 'collapsed';

const WIDTH: Record<SidebarMode, string> = {
  auto: 'md:w-16 lg:w-60',
  expanded: 'w-60',
  collapsed: 'w-16',
};

const LABEL: Record<SidebarMode, string> = {
  auto: 'sr-only lg:not-sr-only',
  expanded: 'not-sr-only',
  collapsed: 'sr-only',
};

export function NavList({ mode, onNavigate }: { mode: SidebarMode; onNavigate?: () => void }) {
  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => (
        <li key={item.to}>
          <NavEntry item={item} labelClass={LABEL[mode]} {...(onNavigate ? { onNavigate } : {})} />
        </li>
      ))}
    </ul>
  );
}

function NavEntry({ item, labelClass, onNavigate }: { item: NavItem; labelClass: string; onNavigate?: () => void }) {
  const Icon = item.icon;
  if (!item.available) {
    return (
      <span
        aria-disabled="true"
        title="Not available in this release"
        className="flex h-10 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground opacity-60"
      >
        <Icon aria-hidden="true" />
        <span className={labelClass}>
          {item.label} <span className="text-xs">(soon)</span>
        </span>
      </span>
    );
  }
  return (
    <Link
      to={item.to}
      title={item.label}
      onClick={onNavigate}
      activeProps={{ className: 'bg-accent text-foreground', 'aria-current': 'page' }}
      inactiveProps={{ className: 'text-muted-foreground' }}
      className="flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon aria-hidden="true" />
      <span className={labelClass}>{item.label}</span>
    </Link>
  );
}

interface SidebarProps {
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
}

export function Sidebar({ mode, onModeChange }: SidebarProps) {
  const collapsed = mode === 'collapsed';
  return (
    <aside
      aria-label="Primary"
      className={cn(
        'fixed inset-y-0 left-0 z-30 hidden flex-col gap-6 border-r border-sidebar-border bg-sidebar p-3 text-sidebar-foreground md:flex',
        WIDTH[mode],
      )}
    >
      <div className="flex h-10 items-center justify-between gap-2 px-1">
        <Wordmark compact={collapsed || mode === 'auto'} />
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => onModeChange(collapsed ? 'expanded' : 'collapsed')}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        </Button>
      </div>
      <nav aria-label="Main">
        <NavList mode={mode} />
      </nav>
    </aside>
  );
}
