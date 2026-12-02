import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { applyTheme, currentTheme, persistTheme, type Theme } from '../../lib/theme';
import { Button } from '../ui/button';

/** Switches between dark (default) and light. Only the non-sensitive preference is persisted. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const Icon = theme === 'dark' ? Sun : Moon;

  function toggle() {
    applyTheme(next);
    persistTheme(next);
    setTheme(next);
  }

  return (
    <Button variant="ghost" size="icon" onClick={toggle} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      <Icon aria-hidden="true" />
    </Button>
  );
}
