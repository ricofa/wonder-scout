import { describe, expect, it } from 'vitest';
import { ENGINE_CONTRACT_VERSION, ENGINE_VERSION, evaluateScouting, toScoutingEngineResponse } from '../src/index.js';
import { BASE_QUERY, amcGoldenPool } from './fixtures/synthetic.js';

describe('integration contract', () => {
  it('wraps a run with the contract version and snapshot id without altering the run', () => {
    const run = evaluateScouting(amcGoldenPool(20), BASE_QUERY);
    const response = toScoutingEngineResponse('snapshot-synthetic-001', run);
    expect(response).toEqual({
      contractVersion: ENGINE_CONTRACT_VERSION,
      snapshotId: 'snapshot-synthetic-001',
      run,
    });
    expect(run.engineVersion).toBe(ENGINE_VERSION);
    expect(run.provenance).toBe('synthetic-fixture');
  });

  it('is JSON-serialisable and round-trips without loss', () => {
    const run = evaluateScouting(amcGoldenPool(20), BASE_QUERY);
    const response = toScoutingEngineResponse('snapshot-synthetic-001', run);
    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
  });

  it('pins the contract version at 1.0.0', () => {
    expect(ENGINE_CONTRACT_VERSION).toBe('1.0.0');
  });
});
