import type { ReactNode } from 'react';
import { Card } from '../../components/ui/card';
import { ThemeToggle } from '../../components/layout/ThemeToggle';
import { Wordmark } from '../../components/layout/Wordmark';

interface AuthLayoutProps {
  title: string;
  description: string;
  footer: ReactNode;
  children: ReactNode;
}

export function AuthLayout({ title, description, footer, children }: AuthLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between px-4 md:px-6">
        <Wordmark />
        <ThemeToggle />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-12 pt-6 md:pt-12">
        <Card className="w-full max-w-md p-6">
          <h1 className="text-[1.75rem] font-semibold leading-9 tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{description}</p>
          <div className="mt-6">{children}</div>
          <div className="mt-6 border-t border-border pt-4 text-sm text-muted-foreground">{footer}</div>
        </Card>
      </main>
    </div>
  );
}
