import { applyCommand, canAffordEffects, previewQuarter, type GameCommand } from '../src/engine/commands';
import { createInitialState, eligibleEndings } from '../src/engine/gameState';
import { CIPHER_SAFE_MONTHS } from '../src/data/constants';
import type { Difficulty, GameState, EventOption } from '../src/types';

export type Strategy = 'steady' | 'high-fee' | 'low-fee' | 'conservative' | 'expansion';
const strategies: Strategy[] = ['steady', 'high-fee', 'low-fee', 'conservative', 'expansion'];

function step(state: GameState, command: GameCommand): GameState {
  const result = applyCommand(state, command);
  if (!result.ok) throw new Error(command.type + ': ' + result.error);
  return result.state;
}

function chooseEvent(state: GameState, strategy: Strategy): EventOption | undefined {
  const event = state.eventQueue[0];
  const choices = event.options.filter(option => canAffordEffects(state, option.effects));
  if (event.id === 'story_official_silver') return choices.find(o => o.id === (strategy === 'conservative' ? 'decline' : 'split')) ?? choices[0];
  return choices.sort((a, b) => score(b) - score(a))[0];
  function score(option: EventOption) {
    const cost = Object.values(option.effects.silver ?? {}).reduce((sum, v) => sum + v, 0);
    const reputation = option.effects.reputation ?? 0;
    return cost + reputation * (state.resources.reputation < 65 ? 3000 : 1200);
  }
}

export function play(seed: number, difficulty: Difficulty, strategy: Strategy, seasons = 28) {
  let state = createInitialState(difficulty, seed, 'simulation-' + seed);
  const initialSilver = state.resources.silver.totalSilver;
  let minCash = initialSilver;
  let golden = false;
  let retired = false;
  let retirementState: GameState | undefined;
  let steady = false;
  let iterations = 0;
  while (state.phase !== 'game_over' && iterations++ < seasons * 25) {
    if (state.phase === 'morning') {
      if (state.completedQuarters >= seasons) break;
      state = step(state, { type: 'beginQuarter' });
    } else if (state.phase === 'event') {
      const choice = chooseEvent(state, strategy);
      state = step(state, { type: 'resolveEvent', eventId: state.eventQueue[0].id, optionId: choice?.id ?? '__unaffordable' });
    } else if (state.phase === 'quarterly') {
      const choices: string[] = [];
      if (state.cipher.monthsUsed >= CIPHER_SAFE_MONTHS[state.cipher.current] - 3) choices.push('cipher_basic');
      if (strategy === 'high-fee' || strategy === 'expansion') {
        if (state.resources.reputation >= 85 && state.pricing.hankouFee < 6) choices.push('aggressive');
        else if (state.resources.reputation < 65) choices.push('attract');
      }
      if (strategy === 'low-fee' && state.pricing.hankouFee > 1.5) choices.push('attract');
      if (strategy === 'conservative' && state.pricing.loanLimit > 10000) choices.push('lower_limit');
      if (strategy === 'expansion' && state.resources.reputation >= 80 && state.pricing.loanLimit < 200000) choices.push('raise_limit');
      const due = state.officialRemittance?.installments.filter(i => i.quarter <= state.completedQuarters + 1).reduce((sum, i) => sum + i.remaining, 0) ?? 0;
      if (due > state.resources.silver.hankou && state.resources.silver.headquarters >= 30000) choices.push('official_funding');
      for (const choice of choices) {
        const decision = state.pendingDecisions.find(d => d.options.some(o => o.id === choice && !o.disabled));
        if (!decision) continue;
        const candidate = step(state, { type: 'select', decisionId: decision.id, optionId: choice });
        try { previewQuarter(candidate); state = candidate; } catch { /* 保持资金约束 */ }
      }
      state = step(state, { type: 'settleQuarter' });
      minCash = Math.min(minCash, state.resources.silver.headquarters + state.resources.silver.hankou + state.resources.silver.zhangjiakou);
    } else if (state.phase === 'annual') {
      if (state.annualStep === 1) {
        for (let i = 0; i < state.annualLedger!.discrepancies.length; i++) {
          if (!state.auditResults[String(i)]) state = step(state, { type: 'audit', index: i, investigate: false });
        }
        state = step(state, { type: 'finishAudit' });
      } else if (state.annualStep === 2) state = step(state, { type: 'dividend', planId: 'div_reserve' });
      else if (state.annualStep === 3) state = step(state, { type: 'finishStaff' });
      else {
        if (eligibleEndings(state).includes('graceful_exit')) { retired = true; retirementState ??= state; }
        golden ||= eligibleEndings(state).includes('golden_age');
        steady ||= eligibleEndings(state).includes('steady_hand');
        state = step(state, { type: 'plan', directive: strategy === 'expansion' ? 'expand' : strategy === 'conservative' ? 'consolidate' : 'reputation' });
      }
    } else throw new Error('未预期阶段 ' + state.phase);
    golden ||= eligibleEndings(state).includes('golden_age');
    steady ||= eligibleEndings(state).includes('steady_hand');
  }
  if (iterations >= seasons * 25) throw new Error('回放超出步数上限');
  const cash = state.resources.silver.totalSilver;
  const journal = state.financialEntries.reduce((sum, entry) => sum + entry.cashChange, 0);
  if (cash - initialSilver !== journal) throw new Error('总银不守恒 seed=' + seed + ' ' + (cash - initialSilver) + ' != ' + journal);
  return { state, cash, minCash, golden, retired, retirementState, steady, failed: state.phase === 'game_over',
    delay: state.officialRemittance?.delayed ?? false, profit: state.financialEntries.reduce((sum, entry) => sum + entry.profit, 0) };
}

if (!process.env.VITEST) {
  for (const difficulty of ['normal', 'hard'] as const) {
    for (const strategy of strategies) {
      const quarters = Number(process.env.JINXIN_BALANCE_QUARTERS ?? 28);
      const results = Array.from({ length: 100 }, (_, i) => play(i + 1, difficulty, strategy, quarters));
      const survivors = results.filter(r => !r.failed);
      const median = (values: number[]) => values.sort((a,b)=>a-b)[Math.floor(values.length / 2)] ?? 0;
      console.log(JSON.stringify({
        difficulty, strategy, quarters, seeds: results.length, survived: survivors.length,
        golden: results.filter(r => r.golden).length, retired: results.filter(r => r.retired).length, steady: results.filter(r => r.steady).length,
        delays: results.filter(r => r.delay).length, medianCash: median(survivors.map(r => r.cash)),
        maxCash: Math.max(...results.map(r => r.cash)), medianProfit: median(results.map(r => r.profit)), medianMinimumCash: median(results.map(r => r.minCash)),
        medianReputation: median(results.map(r => r.state.resources.reputation)),
      }));
    }
  }
}
