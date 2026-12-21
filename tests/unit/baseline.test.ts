import { describe, expect, it } from 'vitest';
import { createInitialState } from '../../src/engine/gameState';
import { simulateSeason, applySimulation } from '../../src/engine/simulation';

describe('经营基线', () => {
  it('困难模式分号库银一致', () => {
    const state = createInitialState('hard');
    expect(state.branches.hankou.silver).toBe(state.resources.silver.hankou);
  });
  it('模拟结果保存当季日期与成长', () => {
    const state = createInitialState();
    const next = applySimulation(state, simulateSeason(state));
    expect(next.date.season).toBe(2);
    expect(next.cipher.monthsUsed).toBe(3);
    expect(next.staff[0].monthsTrained).toBe(state.staff[0].monthsTrained + 3);
    expect(next.logs[0]).toContain('1808年春季终');
  });
});
