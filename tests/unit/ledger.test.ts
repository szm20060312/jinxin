import { describe, expect, it } from 'vitest';
import { applyCommand, canAffordEffects, previewQuarter, type GameCommand } from '../../src/engine/commands';
import { createInitialState, eligibleEndings, refreshTotalSilver } from '../../src/engine/gameState';
import { parseSave, serializeSave } from '../../src/utils/gameStorage';
import { generateSaveSignature } from '../../src/utils/saveSecurity';
import { acceptOfficial, settleOfficial } from '../../src/engine/ledger';
import { generateAnnualLedger, calcDividendOptions } from '../../src/engine/annual';
import { STORY_OFFICIAL_SILVER } from '../../src/data/events';
import type { GameState } from '../../src/types';

const act = (state: GameState, command: GameCommand) => {
  const next = applyCommand(state, command);
  if (!next.ok) throw new Error(next.error + ': ' + command.type);
  return next.state;
};

function restore(state: GameState): GameState {
  const loaded = parseSave(serializeSave('tester', state));
  if (loaded.kind !== 'ready') throw new Error('读档失败');
  return loaded.state;
}

function verifyCash(before: GameState, after: GameState) {
  const entries = after.financialEntries.slice(before.financialEntries.length);
  expect(after.resources.silver.totalSilver - before.resources.silver.totalSilver).toBe(entries.reduce((sum, entry) => sum + entry.cashChange, 0));
  for (const account of ['headquarters','hankou','zhangjiakou','inTransit'] as const) {
    expect(after.resources.silver[account] - before.resources.silver[account]).toBe(entries.reduce((sum, entry) => sum + entry.changes[account], 0));
  }
}

describe('S2 账务', () => {
  it('S1 存档保留阶段与余额、初始化历史起点', () => {
    const old = createInitialState('hard', 42);
    old.completedQuarters = 20;
    old.date = { year: 1813, season: 1, day: 1 };
    old.phase = 'annual';
    old.annualStep = 3;
    const { financialEntries, quarterlyRecords, transferOrders, officialRemittance, operatingDebt,
      emergencyLoan, historyStartQuarter, riskThisQuarter, ...legacy } = old;
    const raw = JSON.stringify({ version: '1.0.0', state: legacy, signature: generateSaveSignature(legacy as GameState), savedAt: '2026-12-21' });
    const loaded = parseSave(raw);
    expect(loaded.kind).toBe('ready');
    if (loaded.kind !== 'ready') throw new Error('migration');
    expect(loaded.state.annualStep).toBe(3);
    expect(loaded.state.historyStartQuarter).toBe(20);
    expect(loaded.state.financialEntries).toEqual([]);
    expect(loaded.state.resources.silver.totalSilver).toBe(310000);
    expect(restore(loaded.state)).toEqual(loaded.state);
  });
  it('调拨先离账后到账、总银变动由流水完整解释', () => {
    let state = createInitialState('normal', 3);
    state.phase = 'quarterly';
    state = act(state, { type: 'prepare' });
    state = act(state, { type: 'select', decisionId: 'silver_ops', optionId: 'send_hankou' });
    const preview = previewQuarter(state);
    expect(preview.resources.silver).toMatchObject({ headquarters: 470000, hankou: 150000, inTransit: 30000, totalSilver: 770000 });
    expect(preview.transferOrders[0].status).toBe('pending');
    const next = act(state, { type: 'settleQuarter' });
    expect(next.transferOrders[0].status).toBe('arrived');
    expect(next.resources.silver.inTransit).toBe(0);
    verifyCash(state, next);
    expect(next.quarterlyRecords[0].ending - next.quarterlyRecords[0].beginning).toBe(next.financialEntries.reduce((sum, e) => sum + e.cashChange, 0));
  });
  it.each(['accept','split','decline'])('官银 %s 分支：本金独立、跨季兑付与回收', optionId => {
    let state = createInitialState('normal', 20);
    state.date = { year: 1808, season: 3, day: 1 };
    state.completedQuarters = 2;
    state.phase = 'event';
    state.eventReturn = 'morning';
    state.eventQueue = [STORY_OFFICIAL_SILVER];
    const accepted = act(state, { type: 'resolveEvent', eventId: STORY_OFFICIAL_SILVER.id, optionId });
    expect(accepted.resources.silver.totalSilver).toBe(770000);
    expect(accepted.triggeredEventIds).toContain(STORY_OFFICIAL_SILVER.id);
    if (optionId === 'decline') { expect(accepted.officialRemittance).toBeNull(); return; }
    state = restore(accepted);
    expect(state.officialRemittance!.escrow).toBe(200000);
    state.completedQuarters = 3;
    state.date.season = 4;
    const due = settleOfficial(state);
    const paid = optionId === 'split' ? 100000 : 150000;
    expect(due.officialRemittance!.paid).toBe(paid);
    expect(due.resources.silver.totalSilver).toBe(770000 - paid + paid * .02);
    expect(due.officialRemittance!.receivables[0].amount).toBe(paid);
    expect(due.officialRemittance!.delayed).toBe(optionId === 'accept');
    verifyCash(state, due);
    const spring = { ...restore(due), completedQuarters: 4, date: { year: 1809, season: 1 as const, day: 1 } };
    const returned = settleOfficial(spring);
    expect(returned.officialRemittance!.paid).toBe(200000);
    expect(returned.officialRemittance!.fees).toBe(4000);
    verifyCash(spring, returned);
    const settled = settleOfficial({ ...returned, completedQuarters: 5 });
    expect(settled.officialRemittance!.escrow).toBe(0);
    expect(settled.officialRemittance!.receivables).toEqual([]);
    expect(settled.resources.silver.totalSilver).toBe(774000);
  });
  it('足额调拨可覆盖全接、避免延付', () => {
    let state = createInitialState('normal', 3);
    state.completedQuarters = 2;
    state.date.season = 3;
    state = acceptOfficial(state, false);
    state = refreshTotalSilver({ ...state, resources: { ...state.resources, silver: { ...state.resources.silver, headquarters: 450000, hankou: 200000 } } });
    state.completedQuarters = 3;
    const next = settleOfficial(state);
    expect(next.officialRemittance!.paid).toBe(200000);
    expect(next.officialRemittance!.delayed).toBe(false);
    verifyCash(state, next);
  });
  it('分红只支付东家和伙友，留存不重复入账', () => {
    const state = createInitialState();
    const ledger = { ...generateAnnualLedger(state), totalProfit: 10000 };
    const plan = calcDividendOptions(ledger, 100000).find(p => p.id === 'div_balanced')!;
    expect(plan.effects.silver.headquarters).toBe(-7500);
    expect(plan.ownerAmount + plan.staffAmount + plan.reserveAmount).toBe(10000);
  });
  it('季度与年度总账、失败结局可验证', () => {
    let state = createInitialState('normal', 72);
    state.triggeredEventIds = ['story_official_silver','story_hankou_flood','story_traitor','story_owner_withdrawal','story_cipher_leak'];
    for (let quarter = 0; quarter < 4; quarter++) {
      state = act(state, { type: 'beginQuarter' });
      if (state.phase === 'event') {
        const event = state.eventQueue[0];
        const option = event.options.find(o => canAffordEffects(state, o.effects));
        state = act(state, { type: 'resolveEvent', eventId: event.id, optionId: option?.id ?? '__unaffordable' });
      }
      const before = state;
      state = act(state, { type: 'settleQuarter' });
      verifyCash(before, state);
    }
    expect(state.phase).toBe('annual');
    expect(state.annualLedger!.year).toBe(1808);
    expect(state.annualLedger!.complete).toBe(true);
    const entries = state.financialEntries.filter(e => e.year === 1808);
    expect(state.annualLedger!.totalProfit).toBe(entries.reduce((sum, e) => sum + e.profit, 0));
    expect(state.annualLedger!.cashChange).toBe(entries.reduce((sum, e) => sum + e.cashChange, 0));
    expect(eligibleEndings({ ...state, resources: { ...state.resources, reputation: 0 }})).toEqual(['disgraced']);
  });
});

it.each(['accept','split','decline'])('官银 %s 完整命令回放至次年', optionId => {
  let state = createInitialState('normal', 100);
  state.date = { year: 1808, season: 3, day: 1 };
  state.completedQuarters = 2;
  state.phase = 'event';
  state.eventReturn = 'morning';
  state.eventQueue = [STORY_OFFICIAL_SILVER];
  state = restore(act(state, { type: 'resolveEvent', eventId: STORY_OFFICIAL_SILVER.id, optionId }));
  for (let count = 0; count < 40; count++) {
    if (state.completedQuarters >= 6 && state.phase === 'morning') break;
    if (state.phase === 'morning') state = act(state, { type: 'beginQuarter' });
    else if (state.phase === 'event') {
      const event = state.eventQueue[0];
      const option = event.options.find(o => canAffordEffects(state, o.effects));
      state = act(state, { type: 'resolveEvent', eventId: event.id, optionId: option?.id ?? '__unaffordable' });
    } else if (state.phase === 'quarterly') {
      const fund = state.pendingDecisions.find(d => d.id === 'silver_ops')!;
      const support = fund.options.find(o => o.id === 'official_funding' && !o.disabled);
      if (support) state = act(state, { type: 'select', decisionId: fund.id, optionId: support.id });
      state = act(state, { type: 'settleQuarter' });
    } else if (state.phase === 'annual') {
      if (state.annualStep === 1) {
        for (let i = 0; i < state.annualLedger!.discrepancies.length; i++) if (!state.auditResults[String(i)]) state = act(state, { type: 'audit', index: i, investigate: false });
        state = act(state, { type: 'finishAudit' });
      } else if (state.annualStep === 2) state = act(state, { type: 'dividend', planId: 'div_reserve' });
      else if (state.annualStep === 3) state = act(state, { type: 'finishStaff' });
      else state = act(state, { type: 'plan', directive: 'consolidate' });
    } else throw new Error('异常终局');
    state = restore(state);
  }
  expect(state.completedQuarters).toBe(6);
  expect(state.annualHistory).toHaveLength(1);
  if (optionId === 'decline') expect(state.officialRemittance).toBeNull();
  else {
    expect(state.officialRemittance!.paid).toBe(200000);
    expect(state.officialRemittance!.fees).toBe(4000);
    expect(state.officialRemittance!.escrow).toBe(0);
  }
  expect(state.financialEntries.reduce((sum, e) => sum + e.cashChange, 0)).toBe(state.resources.silver.totalSilver - 770000);
});

it('查账一次扣 1500 两，已处理不可重复，分红基数减少', () => {
  let state = createInitialState('normal', 2);
  state.phase = 'annual';
  state.date = { year: 1809, season: 1, day: 1 };
  state.annualLedger = { year: 1808, branchReports: [], totalProfit: 10000, totalLoss: 0,
    discrepancies: [{ branchId: 'hankou', amount: 3000, explanation: '待查', actualReason: '商路费' }] };
  state = act(state, { type: 'audit', index: 0, investigate: true });
  expect(state.resources.silver.headquarters).toBe(498500);
  expect(state.annualLedger!.totalProfit).toBe(8500);
  expect(state.auditResults['0']).toBe('investigated');
  expect(applyCommand(state, { type: 'audit', index: 0, investigate: true }).ok).toBe(false);
});

it('调拨绕道延迟一季后到达，全程现金守恒', () => {
  let state = createInitialState('normal', 5);
  state.phase = 'quarterly';
  state.routeRisk = 'delay';
  state = act(state, { type: 'prepare' });
  state = act(state, { type: 'select', decisionId: 'silver_ops', optionId: 'send_hankou' });
  const autumn = act(state, { type: 'settleQuarter' });
  expect(autumn.transferOrders[0].status).toBe('pending');
  expect(autumn.resources.silver.inTransit).toBe(30000);
  verifyCash(state, autumn);
  let next = { ...autumn, phase: 'quarterly' as const, eventQueue: [], pendingDecisions: [] };
  next = act(next, { type: 'prepare' }) as typeof next;
  const arrived = act(next, { type: 'settleQuarter' });
  expect(arrived.transferOrders[0].status).toBe('arrived');
  expect(arrived.resources.silver.inTransit).toBe(0);
  verifyCash(next, arrived);
});

it('途中损失有独立现金流，而非凭空新增或丢失余额', () => {
  let state = createInitialState('normal', 9);
  state.phase = 'quarterly';
  state.routeRisk = 'loss';
  state = act(state, { type: 'prepare' });
  state = act(state, { type: 'select', decisionId: 'silver_ops', optionId: 'send_hankou' });
  const next = act(state, { type: 'settleQuarter' });
  expect(next.transferOrders[0].lost).toBe(1500);
  expect(next.financialEntries.some(e => e.category === 'transfer' && e.cashChange === -1500)).toBe(true);
  verifyCash(state, next);
});

it('低忠诚潜逃时人员、资产、风险和日志同步提交', () => {
  let found = false;
  for (let seed = 1; seed < 200 && !found; seed++) {
    let state = createInitialState('normal', seed);
    const clerk = state.staff.find(s => s.role === 'clerk' && s.stationedAt !== null)!;
    state.staff = state.staff.map(s => s.id === clerk.id ? { ...s, loyalty: 0 } : s);
    state.phase = 'quarterly';
    state = act(state, { type: 'prepare' });
    const next = act(state, { type: 'settleQuarter' });
    if (next.staff.some(s => s.id === clerk.id)) continue;
    expect(next.quarterlyRecords[0].risk).toBe(true);
    expect(next.logs.join('\n')).toContain('携款潜逃');
    expect(next.financialEntries.some(e => e.description === '伙友潜逃')).toBe(true);
    verifyCash(state, next);
    found = true;
  }
  expect(found).toBe(true);
});
