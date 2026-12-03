const TOKEN_LABELS: Readonly<Record<string, string>> = { xg: 'xG', xa: 'xA', pct: '%', per90: 'per 90' };

/**
 * Human-readable label for a metric key the catalog does not name, e.g. `tackles_per90` → "Tackles per 90".
 * Used only when no catalog label exists; it never invents a metric and keeps every token of the key.
 */
export function humanizeMetricKey(key: string): string {
  const tokens = key.split('_').filter((token) => token.length > 0);
  if (tokens.length === 0) return key;
  const words = tokens.map((token) => TOKEN_LABELS[token.toLowerCase()] ?? token.toLowerCase());
  // Capitalise the first word only when it is plain text; acronyms such as xG keep their form.
  const [first = '', ...rest] = words;
  const head = TOKEN_LABELS[tokens[0]!.toLowerCase()] === undefined ? first.charAt(0).toUpperCase() + first.slice(1) : first;
  return [head, ...rest].join(' ').replace(/ %$/, ' %');
}
