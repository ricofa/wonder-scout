import { useRouterState } from '@tanstack/react-router';
import { Menu } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '../ui/button';
import { Drawer } from '../ui/dialog';
import { AccountMenu } from './AccountMenu';
import { Breadcrumbs } from './Breadcrumbs';
import { NavList, Sidebar, type SidebarMode } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { Wordmark } from './Wordmark';

/**
 * Left offset that matches the sidebar width, so content never sits under the fixed sidebar.
 * The sidebar is hidden below md, so every offset must be gated at md: an ungated offset would persist on phones.
 */
const CONTENT_OFFSET: Record<SidebarMode, string> = {
  auto: 'md:pl-16 lg:pl-60',
  expanded: 'md:pl-60',
  collapsed: 'md:pl-16',
};

export function AppShell({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<SidebarMode>('auto');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <Sidebar mode={mode} onModeChange={setMode} />

      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen} title="Navigation">
        <Wordmark />
        <nav aria-label="Main">
          <NavList mode="expanded" onNavigate={() => setDrawerOpen(false)} />
        </nav>
      </Drawer>

      <div className={`flex min-h-dvh min-w-0 flex-col transition-[padding] ${CONTENT_OFFSET[mode]}`}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-border bg-background/95 px-4 backdrop-blur md:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            onClick={() => setDrawerOpen(true)}
          >
            <Menu aria-hidden="true" />
          </Button>
          <Breadcrumbs pathname={pathname} />
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <AccountMenu />
          </div>
        </header>

        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 md:px-6 md:py-8 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
