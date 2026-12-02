import { describe, expect, it } from 'vitest';
import { WORKFLOW_ERROR_CODES, WorkflowError } from '@wonderscout/scouting-workflow';
import { toApiError } from '../src/errors.js';

describe('workflow error mapping', () => {
  it.each(WORKFLOW_ERROR_CODES)('maps workflow code %s to a stable API error, never a generic 500', (code) => {
    const mapped = toApiError(new WorkflowError(code, 'internal detail that must not leak'));
    expect(mapped, `workflow code ${code} is unmapped and would become a 500`).not.toBeNull();
    expect(mapped!.status).not.toBe(500);
    expect(mapped!.message).not.toContain('internal detail');
  });

  it('snapshot_inconsistent is a 422 with its own code', () => {
    const mapped = toApiError(new WorkflowError('snapshot_inconsistent', 'player x has no position record'));
    expect(mapped).toMatchObject({ status: 422, code: 'snapshot_inconsistent' });
  });

  it('mcp_unavailable is a 503 with its own code', () => {
    const mapped = toApiError(new WorkflowError('mcp_unavailable', 'the MCP producer could not be started'));
    expect(mapped).toMatchObject({ status: 503, code: 'mcp_unavailable' });
  });
});
