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
