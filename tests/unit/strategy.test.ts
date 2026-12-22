import { expect, it } from 'vitest';
import { applyCommand, previewQuarter, type GameCommand } from '../../src/engine/commands';
import { createInitialState, ownedSilver } from '../../src/engine/gameState';
import { officialCoverage } from '../../src/engine/ledger';
import type { GameState } from '../../src/types';

function command(state: GameState, action: GameCommand): GameState {
  const result = applyCommand(state, action);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

it('商帮担保增加可用现银并产生等额负债，同季不能重复使用', () => {
  const initial = createInitialState('normal', 1);
  const supported = command(initial, { type: 'relationship', action: 'merchantGuild' });
  expect(supported.resources.silver.hankou).toBe(200000);
  expect(supported.resources.connections.merchantGuild).toBe(35);
  expect(supported.guildDebt).toBe(50000);
  expect(supported.financialEntries[0].profit).toBe(0);
  expect(ownedSilver(supported)).toBe(ownedSilver(initial));
  expect(applyCommand(supported, { type: 'relationship', action: 'owner' }).ok).toBe(false);
});

it('官府引荐真实影响当季业务量，专训只允许一次且扣款', () => {
  const initial = createInitialState('normal', 22);
  initial.phase = 'morning';
  const trained = command(initial, { type: 'train', staffId: initial.staff[0].id });
  expect(trained.staff[0].monthsTrained).toBe(15);
  expect(trained.resources.silver.headquarters).toBe(499000);
  expect(applyCommand(trained, { type: 'train', staffId: initial.staff[1].id }).ok).toBe(false);
  const boosted = command(trained, { type: 'relationship', action: 'government' });
  expect(boosted.marketBoost).toBe(.15);
  // 相同随机序列、相同经营状态，只有业务加成不同。
  const base = command({ ...boosted, marketBoost: 0, phase: 'quarterly' }, { type: 'prepare' });
  const enhanced = { ...base, marketBoost: .15 };
  const plain = command(base, { type: 'settleQuarter' });
  const improved = command(enhanced, { type: 'settleQuarter' });
  expect(improved.branches.hankou.businessVolume).toBeGreaterThan(plain.branches.hankou.businessVolume);
  expect(improved.marketBoost).toBe(0);
});

it('到期款覆盖率计入确定回收的垫款，而非误报缺口', () => {
  const state = createInitialState('normal', 2);
  state.completedQuarters = 4;
  state.resources.silver.hankou = 3508;
  state.officialRemittance = {
    principal: 200000, escrow: 200000, paid: 161330, fees: 3227, delayed: true,
    installments: [{ quarter: 4, remaining: 38670 }], receivables: [{ quarter: 4, amount: 161330 }],
  };
  expect(officialCoverage(state)).toBe(164838);
});

it('密押互斥与可负担的真实效果', () => {
  let state = createInitialState('normal', 4);
  state.phase = 'quarterly';
  state = command(state, { type: 'prepare' });
  state = command(state, { type: 'select', decisionId: 'silver_ops', optionId: 'cipher_basic' });
  state = command(state, { type: 'select', decisionId: 'silver_ops', optionId: 'cipher_advanced' });
  expect(state.selections.silver_ops).toEqual(['cipher_advanced']);
  const preview = previewQuarter(state);
  expect(preview.cipher.current).toBe('advanced');
  expect(preview.resources.silver.headquarters).toBe(498000);
});
