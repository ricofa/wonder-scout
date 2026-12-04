import type { McpServer } from '@anvia/mcp';

/**
 * Short candidate references (Prompt 25D). The Agent passes `C<rank>` as the playerId of a tool call; this guard maps
 * it to the canonical UUID before the MCP server sees it. A model that transcribes a 36-character UUID can no longer
 * send a wrong one: the reference is short, and a UUID that is not a candidate of this run is refused here, without a
 * server call. Nothing here reads the database or changes the snapshot or population guards.
 */
export const CANDIDATE_REF_PATTERN = /^C[1-9][0-9]*$/;

/** The reference the prompt gives a candidate. */
export function candidateRefFor(rank: number): string {
  return `C${rank}`;
}

/** Error code for a playerId that is neither a canonical candidate of this run nor one of its references. */
export const CANDIDATE_NOT_IN_RUN = 'candidate_not_in_run';

type ToolLike = McpServer['tools'][number];
type ToolCall = (input: unknown, context: unknown) => unknown;

export type CandidateRef = { readonly playerId: string; readonly rank: number };

/**
 * Wraps every tool of every server so a `playerId` argument is resolved against this run's candidates. Tools without a
 * string `playerId` pass through unchanged. The wrapped servers are otherwise the same objects.
 */
export function guardCandidateTools(servers: readonly McpServer[], candidates: readonly CandidateRef[]): McpServer[] {
  const canonical = new Set(candidates.map((c) => c.playerId));
  const byRef = new Map(candidates.map((c) => [candidateRefFor(c.rank), c.playerId] as const));
  return servers.map((server) => ({
    ...server,
    tools: server.tools.map((tool) => guardTool(tool, canonical, byRef)),
  }));
}

function guardTool(tool: ToolLike, canonical: ReadonlySet<string>, byRef: ReadonlyMap<string, string>): ToolLike {
  const original = (tool as unknown as { call: ToolCall }).call.bind(tool);
  const wrapped = Object.create(tool) as ToolLike;
  Object.defineProperty(wrapped, 'call', {
    enumerable: true,
    value: (input: unknown, context: unknown) => {
      const playerId = playerIdOf(input);
      if (playerId === undefined) return original(input, context);
      if (canonical.has(playerId)) return original(input, context);
      const resolved = byRef.get(playerId);
      if (resolved !== undefined) return original({ ...(input as object), playerId: resolved }, context);
      return refusal();
    },
  });
  return wrapped;
}

function playerIdOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const value = (input as { playerId?: unknown }).playerId;
  return typeof value === 'string' ? value : undefined;
}

/**
 * A refusal raised the way the MCP adapter raises a server error (`isError: true` throws with the error text), so the
 * Agent records it as a failed invocation carrying the code. The message names no value from the model.
 */
function refusal(): never {
  throw new Error(
    JSON.stringify({
      error: {
        code: CANDIDATE_NOT_IN_RUN,
        message: 'playerId must be a candidate of this run: use the candidate reference from the request (for example C1)',
      },
    }),
  );
}
