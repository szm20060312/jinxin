import { expect, it } from 'vitest';
import { play } from '../../scripts/balance';
import { applyCommand } from '../../src/engine/commands';
import { createInitialState } from '../../src/engine/gameState';
import { refreshTotalSilver } from '../../src/engine/gameState';

it.each(['normal', 'hard'] as const)('真实经营命令连续走完28季 (%s)', difficulty => {
  const result = play(8, difficulty, 'steady');
  expect(result.state.completedQuarters).toBe(28);
  expect(result.state.annualHistory.length).toBe(7);
  expect(result.state.quarterlyRecords.length).toBe(28);
  expect(result.state.annualLedger).toBeNull();
  expect(result.state.phase).toBe('morning');
  expect(result.state.annualHistory.every(a => a.complete)).toBe(true);
  expect(result.steady).toBe(true);
  if (result.retirementState) expect(applyCommand(result.retirementState, { type: 'end', ending: 'graceful_exit' })).toMatchObject({ ok: true, state: { phase: 'game_over', endingType: 'graceful_exit' } });
  expect(applyCommand(result.state, { type: 'end', ending: 'steady_hand' })).toMatchObject({ ok: true, state: { phase: 'game_over', endingType: 'steady_hand' } });
});

it('长期经营策略存在金玉满堂合法路线', () => {
  const result = play(7, 'normal', 'high-fee', 80);
  expect(result.golden).toBe(true);
  expect(applyCommand(result.state, { type: 'end', ending: 'golden_age' })).toMatchObject({ ok: true, state: { endingType: 'golden_age' } });
});

it('正常退出、信誉失败和库银失败均可由真实命令触发', () => {
  const state = createInitialState('normal', 5);
  expect(applyCommand(state, { type: 'end', ending: 'early_exit' })).toMatchObject({ ok: true, state: { endingType: 'early_exit' } });
  const empty = refreshTotalSilver({ ...state, resources: { ...state.resources, silver: { headquarters: 0, hankou: 0, zhangjiakou: 0, inTransit: 0, totalSilver: 0, externalDeposits: 0 } } });
  expect(applyCommand(empty, { type: 'prepare' })).toMatchObject({ ok: true, state: { endingType: 'bankrupt', phase: 'game_over' } });
  expect(applyCommand({ ...state, resources: { ...state.resources, reputation: 0 } }, { type: 'prepare' })).toMatchObject({ ok: true, state: { endingType: 'disgraced', phase: 'game_over' } });
});

it('经营满七年实际年终退隐', () => {
  const result = play(8, 'normal', 'steady', 28);
  expect(result.retirementState).toBeDefined();
  expect(applyCommand(result.retirementState!, { type: 'end', ending: 'graceful_exit' })).toMatchObject({ ok: true, state: { phase: 'game_over', endingType: 'graceful_exit' } });
});
