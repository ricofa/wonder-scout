import { findUserById, type Db } from '@wonderscout/db';
import { ScoutingServiceError } from './errors.js';

/**
 * The authenticated principal. Only the trusted execution layer (the authenticated session, never a request body)
 * may construct this. Every service and read call takes it as a separate argument from the request.
 */
export interface ScoutingContext {
  readonly userId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rejects a principal that is malformed or does not exist. Ownership is then enforced per record. */
export async function requirePrincipal(db: Db, ctx: ScoutingContext): Promise<void> {
  if (!UUID.test(ctx.userId)) {
    throw new ScoutingServiceError('principal_not_found', 'principal is not a valid user id');
  }
  const user = await findUserById(db, ctx.userId);
  if (!user) {
    throw new ScoutingServiceError('principal_not_found', 'principal does not match any user');
  }
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
