import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { LogOut, UserRound } from 'lucide-react';
import { useState } from 'react';
import { fetchSessionUser, SESSION_QUERY_KEY } from '../../features/auth/session';
import { signOutAndClear } from '../../features/auth/sign-out';
import { buttonVariants } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

/** Account menu: name and email come from the Better Auth session, not from a new API endpoint. */
export function AccountMenu() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const { data: user } = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchSessionUser, staleTime: 60_000 });

  async function onSignOut() {
    setSigningOut(true);
    setSignOutError(null);
    const ok = await signOutAndClear(queryClient);
    setSigningOut(false);
    if (ok) {
      await navigate({ to: '/login', replace: true });
    } else {
      setSignOutError('Could not sign out. Check your connection and try again.');
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={buttonVariants({ variant: 'ghost', size: 'icon' })} aria-label="Account menu">
        <UserRound aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel>
          <span className="block font-medium text-foreground">{user?.name ?? 'Signed in'}</span>
          <span className="block truncate text-xs text-muted-foreground">{user?.email ?? ''}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void onSignOut()} disabled={signingOut}>
          <LogOut aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </DropdownMenuItem>
        {signOutError ? (
          <p role="alert" className="px-2 pb-2 pt-1 text-xs text-error">
            {signOutError}
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
