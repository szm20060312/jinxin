import { describe, expect, it } from 'vitest';
import { applyCommand, submitCommand, type GameCommand } from '../../src/engine/commands';
import { createInitialState, eligibleEndings } from '../../src/engine/gameState';
import { parseSave, readSave, writeSave } from '../../src/utils/gameStorage';
import { generateSaveSignature } from '../../src/utils/saveSecurity';
import type { GameState } from '../../src/types';

function run(state: GameState, command: GameCommand): GameState {
  const result = applyCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function startQuarter(state: GameState): GameState {
  let next = run(state, { type: 'beginQuarter' });
  if (next.phase === 'event') {
    const event = next.eventQueue[0];
    const valid = event.options.find(o => applyCommand(next, { type: 'resolveEvent', eventId: event.id, optionId: o.id }).ok)!;
    next = run(next, { type: 'resolveEvent', eventId: event.id, optionId: valid.id });
  }
  return next;
}

function storeMemory(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => { values.set(k, v); },
    removeItem: k => { values.delete(k); },
    key: i => [...values.keys()][i] ?? null,
    clear: () => values.clear(),
  };
}

describe('S1 经营命令与存档', () => {
  it('招聘原子扣款、拒绝重复招聘', () => {
    const initial = run(createInitialState('normal', 4), { type: 'prepare' });
    const staffId = initial.recruitmentCandidate!.id;
    const next = run(initial, { type: 'recruit', staffId });
    expect(next.resources.silver.headquarters).toBe(499500);
    expect(next.staff.length).toBe(9);
    expect(applyCommand(next, { type: 'recruit', staffId }).ok).toBe(false);
    expect(initial.staff.length).toBe(8);
  });
  it('季度选择累计超付时不允许结算', () => {
    let initial = createInitialState('normal', 4);
    initial.resources.silver.headquarters = 40000;
    initial.phase = 'quarterly';
    initial = run(initial, { type: 'prepare' });
    const fund = initial.pendingDecisions.find(d => d.id === 'silver_ops')!;
    initial = run(initial, { type: 'select', decisionId: fund.id, optionId: 'send_hankou' });
    initial = run(initial, { type: 'select', decisionId: fund.id, optionId: 'send_zhangjiakou' });
    expect(applyCommand(initial, { type: 'settleQuarter' }).ok).toBe(false);
    expect(initial.resources.silver.headquarters).toBe(40000);
  });
  it('同一季度命令可确定性重放，结算同步成长、在途与日志', () => {
    const start = startQuarter(run(createInitialState('normal', 42), { type: 'prepare' }));
    const next = run(start, { type: 'settleQuarter' });
    expect(run(JSON.parse(JSON.stringify(start)), { type: 'settleQuarter' })).toEqual(next);
    expect(next.cipher.monthsUsed).toBe(3);
    expect(next.staff[0].monthsTrained).toBe(15);
    expect(next.completedQuarters).toBe(1);
    expect(next.branches.hankou.silver).toBe(next.resources.silver.hankou);
    expect(applyCommand(next, { type: 'settleQuarter' }).ok).toBe(false);
  });
  it('年终步骤和账目年份保留，分红不可重复', () => {
    const initial = createInitialState('normal', 1);
    initial.date = { year: 1812, season: 4, day: 1 };
    initial.completedQuarters = 19;
    initial.triggeredEventIds = ['story_official_silver', 'story_hankou_flood', 'story_traitor', 'story_owner_withdrawal', 'story_cipher_leak'];
    let state = run(startQuarter(initial), { type: 'settleQuarter' });
    expect(state.phase).toBe('annual');
    expect(state.annualLedger!.year).toBe(1812);
    for (let i = 0; i < state.annualLedger!.discrepancies.length; i++) state = run(state, { type: 'audit', index: i, investigate: false });
    state = run(state, { type: 'finishAudit' });
    const raw = writeSave('a', state, null, storeMemory());
    const loaded = parseSave(raw);
    expect(loaded.kind).toBe('ready');
    if (loaded.kind !== 'ready') throw new Error('reload');
    state = run(loaded.state, { type: 'dividend', planId: 'div_balanced' });
    expect(applyCommand(state, { type: 'dividend', planId: 'div_balanced' }).ok).toBe(false);
    state = run(state, { type: 'finishStaff' });
    state = run(state, { type: 'plan', directive: 'consolidate' });
    expect(state.phase).toBe('morning');
    expect(state.annualLedger).toBeNull();
    expect(state.annualDirective).toBe('consolidate');
  });
  it('结局门槛统一且不强制结束', () => {
    const state = createInitialState();
    state.completedQuarters = 19;
    expect(eligibleEndings(state)).toEqual(['early_exit']);
    state.completedQuarters = 20;
    expect(eligibleEndings(state)).toContain('steady_hand');
    state.completedQuarters = 28;
    state.resources.silver.totalSilver = 1200000;
    state.resources.reputation = 85;
    state.phase = 'annual';
    state.annualStep = 4;
    expect(eligibleEndings(state)).toEqual(['early_exit', 'steady_hand', 'golden_age', 'graceful_exit']);
    state.resources.reputation = 0;
    expect(eligibleEndings(state)).toEqual(['disgraced']);
    state.resources.reputation = 1;
    state.resources.silver.totalSilver = 0;
    expect(eligibleEndings(state)).toEqual(['bankrupt']);
  });
  it('旧档迁移保留原始内容，检测其他标签页写入、损坏及未知版本', () => {
    const storage = storeMemory();
    const old = JSON.stringify({ version: '0.1.0', state: createInitialState('hard', 1), savedAt: '2026-01-01' });
    storage.setItem('jinxin_save_a', old);
    const result = readSave('a', storage);
    if (result.kind !== 'ready') throw new Error('migration failed');
    const raw = writeSave('a', result.state, result.raw, storage);
    expect(storage.getItem('jinxin_save_a_legacy')).toBe(old);
    expect(parseSave(raw).kind).toBe('ready');
    expect(() => writeSave('a', result.state, old, storage)).toThrow('其他页面');
    expect(readSave('b', storage).kind).toBe('missing');
    expect(parseSave('broken').kind).toBe('blocked');
    expect(parseSave(JSON.stringify({ version: '999.0.0' })).kind).toBe('blocked');
  });
});

describe('存档边界', () => {
  it('带签名 0.1.0 档验证、保留副本，损坏签名拒绝', () => {
    const state = createInitialState('normal', 1);
    const raw = JSON.stringify({ version: '0.1.0', state, secureVersion: true, savedAt: '2026-01-01' });
    const signature = generateSaveSignature(state);
    expect(parseSave(raw, signature).kind).toBe('ready');
    expect(parseSave(raw, 'invalid').kind).toBe('blocked');
    const storage = storeMemory();
    storage.setItem('jinxin_save_a', raw);
    storage.setItem('jinxin_save_a_sig', signature);
    const migrated = readSave('a', storage);
    if (migrated.kind !== 'ready') throw new Error('migration');
    writeSave('a', migrated.state, raw, storage);
    expect(storage.getItem('jinxin_save_a_backup_0.1.0')).toBe(raw);
    expect(storage.getItem('jinxin_save_a_backup_0.1.0_sig')).toBe(signature);
  });
  it('存储写满时保留最后有效档', () => {
    const storage = storeMemory();
    const state = createInitialState();
    const raw = writeSave('a', state, null, storage);
    const originalSet = storage.setItem;
    storage.setItem = (key, value) => {
      if (key === 'jinxin_save_a') throw new Error('QuotaExceededError');
      originalSet(key, value);
    };
    const next = run(state, { type: 'prepare' });
    expect(() => writeSave('a', next, raw, storage)).toThrow('QuotaExceededError');
    expect(storage.getItem('jinxin_save_a')).toBe(raw);
  });
});

it('旧档未知事件或年终步骤保留原件并要求显式恢复', () => {
  const state = createInitialState();
  state.phase = 'event';
  state.eventQueue = [];
  const raw = JSON.stringify({ version: '0.1.0', state, savedAt: '2026-01-01' });
  const result = parseSave(raw);
  expect(result.kind).toBe('blocked');
  expect(result.raw).toBe(raw);
});

it('旧终局存档保留已结束状态与结局', () => {
  const state = createInitialState();
  state.phase = 'game_over';
  state.endingType = 'steady_hand';
  const raw = JSON.stringify({ version: '0.1.0', state, savedAt: '2026-01-01' });
  const result = parseSave(raw);
  expect(result).toMatchObject({ kind: 'ready', state: { phase: 'game_over', endingType: 'steady_hand' } });
});

it('同一请求重试只提交一次，拒绝旧局次和过期修订', () => {
  const initial = run(createInitialState('normal', 9), { type: 'prepare' });
  const request = { gameId: initial.gameId, expectedRevision: initial.revision, id: 'recruit-1', command: { type: 'recruit' as const, staffId: initial.recruitmentCandidate!.id } };
  const first = submitCommand(initial, request);
  if (!first.ok) throw Error(first.error);
  const retry = submitCommand(first.state, request);
  expect(retry).toEqual(first);
  expect(first.state.resources.silver.headquarters).toBe(499500);
  expect(submitCommand(first.state, { ...request, id: 'old' }).ok).toBe(false);
  expect(submitCommand(first.state, { ...request, gameId: 'other-game' }).ok).toBe(false);
});
