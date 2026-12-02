import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, currentTheme, persistTheme, readStoredTheme, THEME_STORAGE_KEY } from './theme';

describe('theme preference', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies the dark default when nothing is stored', () => {
    expect(readStoredTheme()).toBeNull();
    applyTheme('dark');
    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement).not.toHaveClass('light');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(currentTheme()).toBe('dark');
  });

  it('switches the root class and color-scheme together', () => {
    applyTheme('light');
    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(currentTheme()).toBe('light');
  });

  it('persists only the non-sensitive preference value', () => {
    persistTheme('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(window.localStorage.length).toBe(1);
    expect(readStoredTheme()).toBe('light');
  });

  it('ignores an unknown stored value and falls back to the default', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(readStoredTheme()).toBeNull();
  });

  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });

    expect(readStoredTheme()).toBeNull();
    expect(() => persistTheme('dark')).not.toThrow();
  });
});
