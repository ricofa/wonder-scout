import type { CandidateView, EvidenceRef } from '@wonderscout/shared';
import { describe, expect, it } from 'vitest';
import { buildComparison, parseCompareSearch, parsePlayerIds, selectCandidates } from './compare-model';

const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const C = '10000000-0000-4000-8000-000000000003';
const RUN = '20000000-0000-4000-8000-000000000001';

const labels = new Map([
  ['goals_per90', { label: 'Goals', direction: 'higher' as const }],
  ['assists_per90', { label: 'Assists', direction: 'higher' as const }],
  ['tackles_per90', { label: 'Tackles', direction: 'higher' as const }],
  ['pass_pct', { label: 'Pass accuracy', direction: 'higher' as const }],
]);

function ev(playerId: string, metricKey: string, over: Partial<EvidenceRef> = {}): EvidenceRef {
  return {
    type: 'player_stat',
    playerId,
    season: '2025-26',
    position: 'FWD',
    metricKey,
    normalization: 'per90',
    rawValue: 0.5,
    normalizedValue: 0.5,
    sourceRecordId: `src-${playerId.slice(-1)}-${metricKey}`,
    minutesSourceRecordId: `min-${playerId.slice(-1)}`,
    minutesPlayed: 1800,
    direction: 'higher',
    percentile: 60,
    peerCount: 40,
    ...over,
  } as EvidenceRef;
}

function player(playerId: string, rank: number, evidence: EvidenceRef[]): CandidateView {
  return {
    rank,
    playerId,
    displayName: `Player ${rank}`,
    teamName: 'Team',
    age: 24,
    position: 'FWD',
    minutesPlayed: 1800,
    fitScore: 70,
    evidence,
    coverage: null,
  } as CandidateView;
}

const full = (id: string, rank: number) =>
  player(id, rank, [
    ev(id, 'goals_per90', { percentile: 80 }),
    ev(id, 'assists_per90', { percentile: 50 }),
    ev(id, 'tackles_per90', { percentile: 30 }),
  ]);

describe('parseCompareSearch', () => {
  it('keeps valid, unique ids in order and clamps to three', () => {
    const list = [A, B, C, '30000000-0000-4000-8000-000000000004'].join(',');
    expect(parsePlayerIds(`${A},${A},not-an-id,${B}`)).toEqual([A, B]);
    expect(parsePlayerIds(list)).toEqual([A, B, C]);
  });

  it('drops an invalid run id but keeps valid players', () => {
    expect(parseCompareSearch({ runId: 'nope', players: `${A}` })).toEqual({ players: [A] });
    expect(parseCompareSearch({ runId: RUN, players: undefined })).toEqual({ runId: RUN, players: [] });
  });
});

describe('selectCandidates', () => {
  it('reports ids that are not candidates of the run', () => {
    const { selected, unknown } = selectCandidates([full(A, 1), full(B, 2)], [B, C]);
    expect(selected.map((c) => c.playerId)).toEqual([B]);
    expect(unknown).toEqual([C]);
  });
});

describe('buildComparison', () => {
  it('draws the radar when three metrics share basis, population and direction', () => {
    const model = buildComparison([full(A, 1), full(B, 2)], labels);
    expect(model.radarReason).toBeNull();
    expect(model.radarAxes.map((m) => m.metricKey)).toEqual(['goals_per90', 'assists_per90', 'tackles_per90']);
    expect(model.warnings).toEqual([]);
  });

  it('omits the radar with a reason when fewer than three axes are comparable', () => {
    const a = player(A, 1, [ev(A, 'goals_per90'), ev(A, 'assists_per90')]);
    const b = player(B, 2, [ev(B, 'goals_per90'), ev(B, 'assists_per90')]);
    const model = buildComparison([a, b], labels);
    expect(model.radarAxes).toEqual([]);
    expect(model.radarReason).toContain('at least three metrics');
  });

  it('never compares a metric missing for one player, and names it in a warning', () => {
    const a = full(A, 1);
    const b = player(B, 2, [ev(B, 'goals_per90'), ev(B, 'assists_per90')]);
    const model = buildComparison([a, b], labels);
    const tackles = model.metrics.find((m) => m.metricKey === 'tackles_per90');
    expect(tackles?.issue).toBe('missing');
    expect(tackles?.cells[1]?.value).toBeNull();
    expect(tackles?.direction).toBeNull();
    expect(model.warnings.join(' ')).toContain('Tackles is not compared: missing');
  });

  it('refuses a metric on mixed bases (per 90 against rate as delivered)', () => {
    const a = full(A, 1);
    const b = player(B, 2, [
      ev(B, 'goals_per90'),
      ev(B, 'assists_per90'),
      ev(B, 'tackles_per90', { normalization: 'rate_passthrough' }),
    ]);
    const model = buildComparison([a, b], labels);
    expect(model.metrics.find((m) => m.metricKey === 'tackles_per90')?.issue).toBe('mixed_basis');
    expect(model.radarAxes.map((m) => m.metricKey)).not.toContain('tackles_per90');
  });

  it('refuses a metric against different peer populations', () => {
    const b = player(B, 2, [
      ev(B, 'goals_per90', { peerCount: 12 }),
      ev(B, 'assists_per90'),
      ev(B, 'tackles_per90'),
    ]);
    const model = buildComparison([full(A, 1), b], labels);
    expect(model.metrics.find((m) => m.metricKey === 'goals_per90')?.issue).toBe('population_mismatch');
  });

  it('refuses a metric where the direction of preference differs', () => {
    const b = player(B, 2, [
      ev(B, 'goals_per90'),
      ev(B, 'assists_per90', { direction: 'lower' }),
      ev(B, 'tackles_per90'),
    ]);
    const model = buildComparison([full(A, 1), b], labels);
    const row = model.metrics.find((m) => m.metricKey === 'assists_per90');
    expect(row?.issue).toBe('direction_mismatch');
    expect(row?.direction).toBeNull();
  });

  it('explains a single-player selection instead of drawing a radar', () => {
    const model = buildComparison([full(A, 1)], labels);
    expect(model.radarAxes).toEqual([]);
    expect(model.radarReason).toBe('Select at least two players to compare.');
  });

  it('warns and omits the radar when the selection spans seasons', () => {
    const b = player(B, 2, [
      ev(B, 'goals_per90', { season: '2026-27' }),
      ev(B, 'assists_per90', { season: '2026-27' }),
      ev(B, 'tackles_per90', { season: '2026-27' }),
    ]);
    const model = buildComparison([full(A, 1), b], labels);
    expect(model.radarAxes).toEqual([]);
    expect(model.warnings.join(' ')).toContain('different seasons');
  });

  it('shows unknown metric keys as readable labels, keeping every token of the key', () => {
    const a = player(A, 1, [ev(A, 'xg_per90')]);
    const b = player(B, 2, [ev(B, 'xg_per90')]);
    const model = buildComparison([a, b], labels);
    expect(model.metrics[0]?.label).toBe('xG per 90');
  });

  it('reports null cells as missing, not zero', () => {
    const a = player(A, 1, [ev(A, 'goals_per90', { normalizedValue: 0, percentile: 0 })]);
    const b = player(B, 2, []);
    const model = buildComparison([a, b], labels);
    expect(model.metrics[0]?.cells[0]?.value).toBe(0);
    expect(model.metrics[0]?.cells[1]?.value).toBeNull();
  });
});
