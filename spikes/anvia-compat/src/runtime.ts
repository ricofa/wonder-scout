/**
 * Re-export: the agent runtime limits now live in @wonderscout/scouting-workflow (single source).
 * The spike keeps this path so its existing tests and live probes import unchanged.
 */
export {
  MAX_TOOL_CALLS_PER_RUN,
  RunTimeoutError,
  ToolCallLimitExceededError,
  createToolCallBudget,
  runAgentWithLimits,
  type RunLimits,
  type ToolCallRecord,
} from '@wonderscout/scouting-workflow';
