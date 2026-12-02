import { ClipboardList, Compass, GitCompare, type LucideIcon, Star } from 'lucide-react';

export interface NavItem {
  to: '/discover' | '/scouting' | '/compare' | '/watchlist';
  label: string;
  icon: LucideIcon;
  /** Unfinished routes are shown disabled: no working link and no fabricated data. */
  available: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/discover', label: 'Discover', icon: Compass, available: true },
  { to: '/scouting', label: 'Scouting runs', icon: ClipboardList, available: false },
  { to: '/compare', label: 'Compare', icon: GitCompare, available: false },
  { to: '/watchlist', label: 'Watchlist', icon: Star, available: false },
];

/** Breadcrumb labels for the first path segment. Unknown segments are shown as typed. */
export const SECTION_LABELS: Readonly<Record<string, string>> = {
  discover: 'Discover',
  scouting: 'Scouting runs',
  players: 'Players',
  compare: 'Compare',
  watchlist: 'Watchlist',
};
