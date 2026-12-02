const DEFAULT_API_BASE_URL = 'http://localhost:3000';

/** Normalises the configured API origin: trims whitespace and removes trailing slashes. */
export function resolveApiBaseUrl(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  return (value.length > 0 ? value : DEFAULT_API_BASE_URL).replace(/\/+$/, '');
}

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
