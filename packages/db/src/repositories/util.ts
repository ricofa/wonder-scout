/**
 * Returns the single row from a RETURNING clause. Throws if none came back, so a failed write never
 * surfaces as `undefined` to a caller.
 */
export function one<T>(rows: readonly T[], what: string): T {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`${what}: expected one row, got none`);
  }
  return row;
}

/** Returns the value or throws with a clear message. Used for lookups that must exist. */
export function required<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) {
    throw new Error(`${what} not found`);
  }
  return value;
}
