import { isUuid, type ScoutingContext } from '@wonderscout/scouting-service';
import { ToolError } from './errors.js';

/** Environment variable the trusted launcher sets to the authenticated user this server acts for. */
export const PRINCIPAL_ENV = 'WONDERSCOUT_MCP_PRINCIPAL_ID';

/**
 * Builds the principal from the launcher's environment, never from tool arguments. The MCP client (an LLM) can
 * only send tool arguments, so no identity it supplies can reach this function.
 */
export function principalFromEnv(env: Readonly<Record<string, string | undefined>>): ScoutingContext {
  const raw = env[PRINCIPAL_ENV];
  if (raw === undefined || raw.trim() === '' || !isUuid(raw)) {
    throw new ToolError('principal_missing', `${PRINCIPAL_ENV} must be set to the id of an existing user`);
  }
  return { userId: raw };
}
