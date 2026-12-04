import { describe, expect, it } from 'vitest';
import { NINE_POSITION_FAMILIES, positionFamily } from '../src/ingestion/index.js';

describe('nine-position family mapping (owner-approved)', () => {
  it('maps every approved exact label to its family, with DMC, DML and DMR all under DMF', () => {
    expect(['DMC', 'DML', 'DMR'].map(positionFamily)).toEqual(['DMF', 'DMF', 'DMF']);
    expect(positionFamily('GK')).toBe('GK');
    expect(positionFamily('DC')).toBe('CB');
    expect(['DL', 'DR'].map(positionFamily)).toEqual(['FB', 'FB']);
    expect(positionFamily('MC')).toBe('CMF');
    expect(positionFamily('AMC')).toBe('AMF');
    expect(['AMR', 'MR', 'FWR'].map(positionFamily)).toEqual(['RWF', 'RWF', 'RWF']);
    expect(['AML', 'ML', 'FWL'].map(positionFamily)).toEqual(['LWF', 'LWF', 'LWF']);
    expect(positionFamily('FW')).toBe('FW');
  });

  it('returns null for labels with no approved family, so they are never counted', () => {
    expect(positionFamily('Sub')).toBeNull();
    expect(positionFamily('')).toBeNull();
  });

  it('covers exactly the nine families', () => {
    const families = new Set(['GK', 'DC', 'DL', 'DMC', 'MC', 'AMC', 'AMR', 'AML', 'FW'].map(positionFamily));
    expect([...families].sort()).toEqual([...NINE_POSITION_FAMILIES].sort());
  });
});
