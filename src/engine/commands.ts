import type { GameState, GameOverType, EventEffects, DecisionOption, Staff, } from '../types';
import { eligibleEndings, refreshTotalSilver } from './gameState';
import { generateMorningBriefs } from './morning';
import { generateQuarterlyDecisions } from './decisions';
import { generateQuarterlyEvent, shouldTriggerQuarterlyEvent } from './quarterlyEvents';
import { getFirstPendingStoryEvent, markEventTriggered } from './events';
import { calcDividendOptions, generateAnnualLedger } from './annual';
import { applySimulation, simulateSeason } from './simulation';
import { checkAchievements } from './achievements';
import { generateApprentice, RECRUITABLE_POOL } from '../data/staff';
import { clamp, withRandom } from '../utils/random';
import { acceptOfficial, recordCash, operatingDate, reservedHeadquarters, settleOfficial } from './ledger';

export type GameCommand =
  | { type: 'prepare' }
  | { type: 'beginQuarter' }
  | { type: 'select'; decisionId: string; optionId: string }
  | { type: 'settleQuarter' }
  | { type: 'resolveEvent'; eventId: string; optionId: string }
  | { type: 'recruit'; staffId: number }
  | { type: 'audit'; index: number; investigate: boolean }
  | { type: 'finishAudit' }
  | { type: 'dividend'; planId: string }
  | { type: 'staffChoice'; staffId: number; choice: 'keep' | 'transfer' | 'dismiss' }
  | { type: 'finishStaff' }
  | { type: 'plan'; directive: NonNullable<GameState['annualDirective']> }
  | { type: 'end'; ending: GameOverType }
  | { type: 'guide'; skipped: boolean };

export type CommandResult = { ok: true; state: GameState } | { ok: false; error: string };

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function addLog(state: GameState, message: string): GameState {
  return { ...state, logs: [message, ...state.logs].slice(0, 50) };
}

export function applyEffects(state: GameState, effects: EventEffects): GameState {
  const silver = { ...state.resources.silver };
  for (const key of ['headquarters', 'hankou', 'zhangjiakou', 'inTransit'] as const) {
    silver[key] += effects.silver?.[key] ?? 0;
    requireCondition(Number.isFinite(silver[key]) && silver[key] >= 0, '库银不足，无法支付本次支出。');
  }
  silver.externalDeposits = Math.max(0, silver.externalDeposits + (effects.externalDeposits ?? 0));
  const connections = { ...state.resources.connections };
  for (const key of ['government', 'merchantGuild', 'owner'] as const) {
    connections[key] = clamp(connections[key] + (effects.connections?.[key] ?? 0), 0, 100);
  }
  return refreshTotalSilver({
    ...state,
    resources: { silver, connections, reputation: clamp(state.resources.reputation + (effects.reputation ?? 0), 0, 100) },
    cipher: effects.cipherChange ? { current: effects.cipherChange, monthsUsed: 0 } : state.cipher,
    staff: effects.staffLoyalty ? state.staff.map(s => ({ ...s, loyalty: clamp(s.loyalty + effects.staffLoyalty!, 0, 100) })) : state.staff,
  });
}

function failure(state: GameState): GameState {
  if (state.phase === 'game_over') return state;
  const ending = eligibleEndings(state)[0];
  if (ending !== 'bankrupt' && ending !== 'disgraced') return state;
  return addLog({ ...state, phase: 'game_over', endingType: ending }, ending === 'bankrupt' ? '库银耗尽，经营难以为继。' : '信誉归零，字号崩塌。');
}

function nextCandidate(state: GameState): Staff {
  return generateApprentice(Math.max(1000, ...state.staff.map(s => s.id)) + 1, 'headquarters');
}

export function availableRecruits(state: GameState): Staff[] {
  if (state.phase !== 'morning') return [];
  const pool = RECRUITABLE_POOL.filter(p => !state.staff.some(s => s.id === p.id) &&
    state.date.year >= (p.id <= 104 ? 1810 : 1820)).map(p => ({ ...p, stationedAt: 'headquarters' as const }));
  if (state.staff.length < 12 && state.recruitmentCandidate) pool.push({ ...state.recruitmentCandidate, stationedAt: 'headquarters' });
  return pool;
}

function prepare(state: GameState): GameState {
  if (state.phase === 'morning') {
    return {
      ...state,
      morningBriefs: state.morningBriefs.length ? state.morningBriefs : generateMorningBriefs(state),
      recruitmentCandidate: state.recruitmentCandidate ?? nextCandidate(state),
    };
  }
  if (state.phase === 'quarterly' && !state.pendingDecisions.length) {
    return { ...state, pendingDecisions: generateQuarterlyDecisions(state) };
  }
  if (state.phase === 'event' && !state.eventQueue.length) {
    const story = getFirstPendingStoryEvent(state);
    return story ? { ...state, eventQueue: [story] } : prepare({ ...state, phase: state.eventReturn });
  }
  return state;
}

function priceOption(state: GameState, option: DecisionOption): GameState {
  const pricing = { ...state.pricing };
  if (['aggressive', 'attract', 'volume', 'give_discount'].includes(option.id)) {
    const raise = option.id === 'aggressive';
    pricing.hankouFee = clamp(Math.round((pricing.hankouFee + (raise ? 1 : -1)) * 10) / 10, 1.5, 6);
    pricing.zhangjiakouFee = clamp(Math.round((pricing.zhangjiakouFee + (raise ? 1 : -1)) * 10) / 10, 2, 7);
  }
  if (['aggressive', 'attract', 'volume', 'accept_deposit'].includes(option.id)) {
    const raise = option.id === 'attract' || option.id === 'accept_deposit';
    pricing.depositRate = clamp(Math.round((pricing.depositRate + (raise ? .5 : -.5)) * 10) / 10, .8, 4);
  }
  if (option.id === 'open_route') pricing.zhangjiakouFee = Math.min(7, Math.round((pricing.zhangjiakouFee + .3) * 10) / 10);
  if (option.id === 'match_price') pricing.hankouFee = 1.8;
  if (option.id === 'raise_limit') pricing.loanLimit = Math.round(pricing.loanLimit * 1.5);
  if (option.id === 'lower_limit') pricing.loanLimit = Math.max(10000, Math.round(pricing.loanLimit * .6));
  return { ...state, pricing };
}

export function selectedOptions(state: GameState): DecisionOption[] {
  return state.pendingDecisions.flatMap(d => (state.selections[d.id] ?? []).map(id => {
    const option = d.options.find(o => o.id === id);
    requireCondition(option && !option.disabled, '选择已失效，请重新决定。');
    return option;
  }));
}

export function previewQuarter(state: GameState): GameState {
  let next = state;
  const options = selectedOptions(state);
  requireCondition(!(options.some(o => o.id === 'raise_limit') && options.some(o => o.id === 'lower_limit')), '放款上限只能选择一个方向。');
  const costs: NonNullable<EventEffects['silver']> = {};
  for (const o of options) {
    for (const key of ['headquarters', 'hankou', 'zhangjiakou', 'inTransit'] as const) {
      const amount = o.effects.silver?.[key] ?? 0;
      costs[key] = (costs[key] ?? 0) + Math.min(0, amount);
    }
  }
  applyEffects(state, { silver: costs });
  for (const o of options) {
    const before = next;
    next = priceOption(applyEffects(next, o.effects), o);
    next = recordCash(before, next, o._fundTransfer ? 'transfer' : 'decision', o.label, o._fundTransfer ? 0 : undefined);
    if (o._fundTransfer) {
      const source = (['headquarters', 'hankou', 'zhangjiakou'] as const).find(account => (o.effects.silver?.[account] ?? 0) < 0);
      requireCondition(source, '调拨缺少来源。');
      next = { ...next, transferOrders: [...next.transferOrders, {
        id: state.gameId + '-' + state.completedQuarters + '-' + o.id, source,
        target: o._fundTransfer.target, amount: o._fundTransfer.amount,
        departureQuarter: state.completedQuarters, arrivalQuarter: state.completedQuarters + 1, status: 'pending',
      }] };
    }
    if (o.id === 'inspect') {
      const branchId = next.branches.hankou.managerLoyalty <= next.branches.zhangjiakou.managerLoyalty ? 'hankou' : 'zhangjiakou';
      const branch = next.branches[branchId];
      next = addLog({ ...next, branches: { ...next.branches, [branchId]: { ...branch, managerLoyalty: Math.min(100, branch.managerLoyalty + 5) } } },
        '巡查' + branch.name + '：掌柜忠诚 +5，当前经营状态 ' + branch.status);
    }
    if (o._staffDispatch) {
      const { staffId, targetStation } = o._staffDispatch;
      requireCondition(next.staff.some(s => s.id === staffId), '该伙友已离号。');
      next = { ...next, staff: next.staff.map(s => s.id === staffId ? { ...s, stationedAt: targetStation } : s) };
    }
  }
  return next;
}

function settleQuarter(state: GameState): GameState {
  let effective = previewQuarter(state);
  effective = failure(effective);
  if (effective.phase === 'game_over') return effective;
  const options = selectedOptions(state);
  effective = settleOfficial(effective);
  const next = applySimulation(effective, simulateSeason(effective));
  let result: GameState = {
    ...next, completedQuarters: state.completedQuarters + 1,
    morningBriefs: [], recruitmentCandidate: null, pendingDecisions: [], selections: {},
    eventQueue: [], annualLedger: null, annualStep: 1, auditResults: {}, staffChoices: {},
    phase: 'morning',
  };
  result = addLog(result, '季度决策：' + (options.map(o => o.label).join('；') || '维持现状'));
  for (const achievement of checkAchievements(result)) {
    result = addLog({ ...result, unlockedAchievements: [...result.unlockedAchievements, achievement.id] }, achievement.logMessage);
  }
  result = failure(result);
  if (result.phase === 'game_over') return result;
  if (state.date.season === 4) {
    result = { ...result, annualLedger: generateAnnualLedger({ ...result, date: state.date }), phase: 'annual' };
  }
  const story = getFirstPendingStoryEvent(result);
  if (story) {
    result = { ...result, eventReturn: result.phase === 'annual' ? 'annual' : 'morning', eventQueue: [story], phase: 'event' };
  }
  return prepare(result);
}

function resolveEvent(state: GameState, eventId: string, optionId: string): GameState {
  const event = state.eventQueue[0];
  requireCondition(state.phase === 'event' && event?.id === eventId, '该事件已经处理或不存在。');
  const option = event.options.find(o => o.id === optionId);
  requireCondition(option, '该事件选项不存在。');
  let next = applyEffects(state, option.effects);
  const capital = option._crisisAction === 'ownerBailout' || option._crisisAction === 'loanShark';
  next = recordCash(state, next, capital ? 'capital' : 'event', event.title + ' · ' + option.text, capital ? 0 : undefined, operatingDate(state));
  if (event.id === 'story_official_silver' && ['accept','split'].includes(option.id)) next = acceptOfficial(next, option.id === 'split');
  if (option._crisisAction === 'loanShark') next.emergencyLoan += 50000;
  if (event.type === 'crisis') next.riskThisQuarter = true;
  if (option._addApprentice) next = { ...next, staff: [...next.staff, nextCandidate(next)] };
  if (option._hireStaff && !next.staff.some(s => s.id === option._hireStaff?.id)) {
    next = { ...next, staff: [...next.staff, option._hireStaff] };
  }
  const season = state.date.year * 4 + state.date.season;
  if (option._crisisAction === 'banquet') next.lastBanquetSeason = season;
  if (option._crisisAction === 'guarantee') next.lastGuaranteeSeason = season;
  if (option._crisisAction === 'ownerBailout') next.ownerBailoutUsed = true;
  if (event.type === 'story') next = markEventTriggered(next, event);
  next = addLog(next, '【' + event.title + '】' + option.outcomeDescription);
  next = failure({ ...next, eventQueue: [], phase: state.eventReturn });
  if (next.phase === 'annual' && next.annualLedger) next = { ...next, annualLedger: generateAnnualLedger({ ...next, date: { year: next.annualLedger.year, season: 4, day: 90 } }) };
  return prepare(next);
}

function annualCommand(state: GameState, command: GameCommand): GameState {
  const ledger = state.annualLedger;
  requireCondition(state.phase === 'annual' && ledger, '当前没有待处理的年终账目。');
  let next = state;
  switch (command.type) {
    case 'audit': {
      requireCondition(state.annualStep === 1 && ledger.discrepancies[command.index], '该账目不能处理。');
      const key = String(command.index);
      requireCondition(!state.auditResults[key], '此差异已处理。');
      if (command.investigate) {
        next = recordCash(state, applyEffects(next, { silver: { headquarters: -1500 } }), 'audit', '年终查账', -1500, operatingDate(state));
        const profit = ledger.totalProfit - 1500;
        next.annualLedger = { ...ledger, totalProfit: profit, totalLoss: Math.max(0, -profit), expenses: (ledger.expenses ?? 0) + 1500, cashChange: (ledger.cashChange ?? 0) - 1500 };
      }
      const discrepancy = ledger.discrepancies[command.index];
      return addLog({ ...next, auditResults: { ...next.auditResults, [key]: command.investigate ? 'investigated' : 'accepted' } },
        '年终查账：' + (command.investigate ? discrepancy.actualReason ?? discrepancy.explanation : discrepancy.explanation));
    }
    case 'finishAudit':
      requireCondition(state.annualStep === 1 && ledger.discrepancies.every((_, i) => state.auditResults[String(i)]), '请先处理全部差异。');
      return { ...state, annualStep: 2 };
    case 'dividend': {
      requireCondition(state.annualStep === 2, '本年分红已经处理。');
      const plan = calcDividendOptions(ledger, reservedHeadquarters(state)).find(p => p.id === command.planId);
      requireCondition(plan, '请选择有效的分红方案。');
      next = recordCash(state, applyEffects(state, plan.effects), 'dividend', '年终分红', 0, operatingDate(state));
      return addLog({ ...next, annualStep: 3 }, ledger.year + '年分红：' + plan.name + '，东家 ' + plan.ownerAmount + ' 两，伙友 ' + plan.staffAmount + ' 两');
    }
    case 'staffChoice':
      requireCondition(state.annualStep === 3 && state.staff.some(s => s.id === command.staffId), '该人事决定不可用。');
      return { ...state, staffChoices: { ...state.staffChoices, [command.staffId]: command.choice } };
    case 'finishStaff': {
      requireCondition(state.annualStep === 3, '本年人事已处理。');
      const dismiss = state.staff.some(s => state.staffChoices[s.id] === 'dismiss');
      const stations: Record<string, Staff['stationedAt']> = { headquarters: 'hankou', hankou: 'zhangjiakou', zhangjiakou: 'headquarters' };
      next = { ...state, staff: state.staff.filter(s => state.staffChoices[s.id] !== 'dismiss').map(s => {
        const transfer = state.staffChoices[s.id] === 'transfer';
        return { ...s, stationedAt: transfer ? stations[s.stationedAt ?? 'headquarters'] : s.stationedAt, loyalty: clamp(s.loyalty + (transfer ? -5 : 5) - (dismiss ? 3 : 0), 0, 100) };
      }), annualStep: 4 };
      return addLog(applyEffects(next, { reputation: dismiss ? -2 : 0 }), ledger.year + '年人事评定完成');
    }
    case 'plan':
      requireCondition(state.annualStep === 4, '请先完成人事评定。');
      return prepare(addLog({ ...state, annualDirective: command.directive, annualHistory: [...state.annualHistory, ledger],
        annualLedger: null, annualStep: 1, auditResults: {}, staffChoices: {}, phase: 'morning' }, state.date.year + '年来年规划已定。'));
    default: throw new Error('无效的年终操作。');
  }
}

function execute(state: GameState, command: GameCommand): GameState {
  if (command.type === 'prepare') return prepare(state);
  requireCondition(state.phase !== 'game_over', '经营已经结束。');
  switch (command.type) {
    case 'beginQuarter': {
      requireCondition(state.phase === 'morning', '本季已经开始。');
      const event = shouldTriggerQuarterlyEvent(state) ? generateQuarterlyEvent(state) : null;
      const next = { ...state, selections: {}, pendingDecisions: [], eventQueue: event ? [event] : [],
        phase: event ? 'event' as const : 'quarterly' as const, eventReturn: 'quarterly' as const };
      return prepare(next);
    }
    case 'select': {
      requireCondition(state.phase === 'quarterly', '当前不能选择季度决策。');
      const decision = state.pendingDecisions.find(d => d.id === command.decisionId);
      const option = decision?.options.find(o => o.id === command.optionId);
      requireCondition(decision && option && !option.disabled, '该选择不可用。');
      let ids = state.selections[decision.id] ?? [];
      if (!decision.multiSelect || option.id === 'silver_none') ids = [option.id];
      else if (ids.includes(option.id)) ids = ids.filter(id => id !== option.id);
      else {
        ids = ids.filter(id => id !== 'silver_none' && !(option.id === 'raise_limit' && id === 'lower_limit') && !(option.id === 'lower_limit' && id === 'raise_limit'));
        ids = [...ids, option.id];
      }
      return { ...state, selections: { ...state.selections, [decision.id]: ids } };
    }
    case 'settleQuarter':
      requireCondition(state.phase === 'quarterly', '本季已结算。');
      return settleQuarter(state);
    case 'resolveEvent': return resolveEvent(state, command.eventId, command.optionId);
    case 'recruit': {
      const candidate = availableRecruits(state).find(s => s.id === command.staffId);
      requireCondition(candidate, '该伙友已入号或本阶段不可招募。');
      const cost = candidate.role === 'clerk' ? 3000 : 500;
      const next = recordCash(state, applyEffects(state, { silver: { headquarters: -cost } }), 'recruit', '招聘 ' + candidate.name);
      return addLog({ ...next, staff: [...next.staff, candidate], recruitmentCandidate: candidate.id === state.recruitmentCandidate?.id ? nextCandidate({ ...next, staff: [...next.staff, candidate] }) : state.recruitmentCandidate }, '「' + candidate.name + '」加入本号。');
    }
    case 'end': {
      requireCondition(eligibleEndings(state).includes(command.ending), '尚未满足此结局条件。');
      return addLog({ ...state, phase: 'game_over', endingType: command.ending }, '大掌柜结束经营。');
    }
    case 'guide': return addLog({ ...state, guideCompleted: true }, command.skipped ? '大掌柜跳过了新手教程。' : '大掌柜阅览完毕，正式上任。');
    default: return annualCommand(state, command);
  }
}

/** 业务命令在一个快照中完成，失败时保持输入不变。 */
export function applyCommand(state: GameState, command: GameCommand): CommandResult {
  try {
    const { value, seed } = withRandom(state.randomSeed, () => failure(refreshTotalSilver(execute(state, command))));
    return { ok: true, state: { ...value, revision: state.revision + 1, randomSeed: seed } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '操作失败，请重试。' };
  }
}
