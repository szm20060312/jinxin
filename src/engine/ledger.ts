import type { GameState, FinancialEntry, CashAccount, GameDate } from '../types';
import { refreshTotalSilver } from './gameState';

const accounts: CashAccount[] = ['headquarters', 'hankou', 'zhangjiakou', 'inTransit'];

/** 按原始余额记录现金流，利润单独标记，调拨和本金不进入利润。 */
export function recordCash(before: GameState, after: GameState, category: FinancialEntry['category'],
  description: string, profit?: number, date: GameDate = before.date, gross?: { revenue: number; expense: number }): GameState {
  const changes = Object.fromEntries(accounts.map(key => [key, after.resources.silver[key] - before.resources.silver[key]])) as Record<CashAccount, number>;
  const cashChange = accounts.reduce((sum, key) => sum + changes[key], 0);
  const netProfit = profit ?? cashChange;
  const entry = { year: date.year, season: date.season, category, description, changes, cashChange, profit: netProfit,
    revenue: gross?.revenue ?? Math.max(0, netProfit), expense: gross?.expense ?? Math.max(0, -netProfit) };
  if (cashChange === 0 && (profit ?? 0) === 0 && accounts.every(k => changes[k] === 0)) return after;
  return {
    ...after, financialEntries: [...after.financialEntries, entry],
    quarterlyRecords: after.quarterlyRecords.map(record => record.year === date.year && record.season === date.season
      ? { ...record, ending: record.ending + cashChange, netIncome: record.netIncome + entry.profit,
          risk: record.risk || after.riskThisQuarter }
      : record),
  };
}

export function operatingDate(state: GameState): GameDate {
  const annual = state.annualLedger?.year;
  if (annual !== undefined && (state.phase === 'annual' || state.eventReturn === 'annual' && state.phase === 'event')) {
    return { year: annual, season: 4, day: 90 };
  }
  if (state.phase === 'event' && state.eventReturn === 'morning' && state.completedQuarters > 0) {
    return state.date.season === 1 ? { year: state.date.year - 1, season: 4, day: 90 } :
      { year: state.date.year, season: (state.date.season - 1) as GameDate['season'], day: 90 };
  }
  return state.date;
}

export function officialDue(state: GameState, quarter = state.completedQuarters): number {
  return state.officialRemittance?.installments.filter(i => i.quarter <= quarter).reduce((sum, i) => sum + i.remaining, 0) ?? 0;
}

export function officialCoverage(state: GameState, quarter = state.completedQuarters): number {
  const recoverable = state.officialRemittance?.receivables.filter(r => r.quarter <= quarter).reduce((sum, r) => sum + r.amount, 0) ?? 0;
  const arriving = state.transferOrders.filter(order => order.status === 'pending' && order.target === 'hankou' && order.arrivalQuarter <= quarter)
    .reduce((sum, order) => sum + order.amount - (order.lost ?? 0), 0);
  return state.resources.silver.hankou + recoverable + arriving;
}

export function acceptOfficial(state: GameState, split: boolean): GameState {
  const principal = 200000;
  // 当前为秋季时，第一笔在冬季结算。分批方案将余款安排于来年春。
  const due = state.completedQuarters + 1;
  return { ...state, officialRemittance: {
    principal, escrow: principal, installments: split
      ? [{ quarter: due, remaining: 100000 }, { quarter: due + 1, remaining: 100000 }]
      : [{ quarter: due, remaining: principal }],
    receivables: [], paid: 0, fees: 0, delayed: false,
  } };
}

/** 兑付垫款于下一季回收，客户本金始终独立于自有银。 */
export function settleOfficial(state: GameState): GameState {
  const original = state.officialRemittance;
  if (!original) return state;
  const contract = { ...original, installments: original.installments.map(i => ({ ...i })), receivables: [...original.receivables] };
  let next: GameState = {
    ...state, officialRemittance: contract,
    resources: { ...state.resources, silver: { ...state.resources.silver } },
  };
  const recovery = contract.receivables.filter(r => r.quarter <= state.completedQuarters).reduce((sum, r) => sum + r.amount, 0);
  if (recovery > 0) {
    const before = next;
    contract.escrow -= recovery;
    contract.receivables = contract.receivables.filter(r => r.quarter > state.completedQuarters);
    next = refreshTotalSilver({ ...next, resources: { ...next.resources, silver: { ...next.resources.silver, hankou: next.resources.silver.hankou + recovery } } });
    next = recordCash(before, next, 'remittance', '官银垫款收回', 0);
  }
  for (const installment of contract.installments.filter(i => i.quarter <= state.completedQuarters && i.remaining > 0)) {
    const paid = Math.min(installment.remaining, next.resources.silver.hankou);
    const fee = Math.round(paid * .02);
    const before = next;
    installment.remaining -= paid;
    contract.paid += paid;
    contract.fees += fee;
    if (paid > 0) contract.receivables.push({ quarter: state.completedQuarters + 1, amount: paid });
    next = refreshTotalSilver({ ...next, resources: { ...next.resources, silver: {
      ...next.resources.silver, hankou: next.resources.silver.hankou - paid, headquarters: next.resources.silver.headquarters + fee,
    } } });
    next = recordCash(before, next, 'remittance', '官银兑付 ' + paid + ' 两，汇费 ' + fee + ' 两', fee);
    if (installment.remaining > 0) {
      installment.quarter = state.completedQuarters + 1;
      contract.delayed = true;
      next = { ...next, riskThisQuarter: true, resources: { ...next.resources, reputation: Math.max(0, next.resources.reputation - 10) },
        logs: ['官银兑付延误，尚欠 ' + installment.remaining + ' 两。', ...next.logs].slice(0, 50) };
    } else {
      next = { ...next, resources: { ...next.resources, reputation: Math.min(100, next.resources.reputation + 4) },
        logs: ['官银如约兑付 ' + paid + ' 两。次季收回垫款。', ...next.logs].slice(0, 50) };
    }
  }
  return next;
}

export function reservedHeadquarters(state: GameState): number {
  return Math.max(0, state.resources.silver.headquarters - state.operatingDebt - state.emergencyLoan - state.guildDebt);
}
