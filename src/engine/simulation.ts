// ============================================================
// 季度模拟引擎 —— 《晋·信》
//
// 每季自动运行一次，计算：
// 1. 各分号汇兑业务量 & 汇费收入
// 2. 存银利息支出
// 3. 放款利息收入
// 4. 伙友薪资支出
// 5. 信誉自然变动
// ============================================================

import type { GameState, CashAccount } from '../types';
import type { SeasonIncome } from './resources';
import { BASE_REMITTANCE_VOLUME, getReputationMultiplier, MONTHLY_SALARY, IN_TRANSIT_ARRIVAL_RATE, DEPOSIT_GROWTH_RATE, DEPOSIT_DECLINE_RATE } from '../data/constants';
import { random, randomVariance, clamp } from '../utils/random';
import { calcSeasonalReputationChange } from './reputation';
import { refreshTotalSilver } from './gameState';
import { recordCash } from './ledger';

// ---- 主营：汇兑业务 ----

/**
 * 计算一个分号本季的汇兑业务量
 *
 * 公式：基础量 × 信誉倍率 × 分号掌柜能力修正 × 随机波动(±15%)
 */
function calcBranchRemittanceVolume(
  state: GameState,
  branchId: 'hankou' | 'zhangjiakou'
): number {
  const branch = state.branches[branchId];
  const baseVolume = BASE_REMITTANCE_VOLUME[branchId];

  // 信誉倍率
  const reputationMultiplier = getReputationMultiplier(
    state.resources.reputation >= 85
      ? 'golden'
      : state.resources.reputation >= 70
        ? 'excellent'
        : state.resources.reputation >= 40
          ? 'average'
          : state.resources.reputation >= 20
            ? 'shaky'
            : 'ruined'
  );

  // 掌柜能力修正（50 为基准，每点加减 1%）
  const managerModifier = 1 + (branch.managerAbility - 50) / 100;

  // 驻场伙友能力修正（取驻场 clerks 平均能力，无人时默认 50）
  const stationedClerks = state.staff.filter(
    s => s.role === 'clerk' && s.stationedAt === branchId
  );
  const clerkAvgAbility = stationedClerks.length > 0
    ? stationedClerks.reduce((sum, s) => sum + s.ability, 0) / stationedClerks.length
    : 50;
  const staffModifier = 0.7 * managerModifier + 0.3 * (clerkAvgAbility / 50);

  // 分号状态修正
  const statusModifier = branch.status === 'crisis' ? 0.3 : branch.status === 'recovering' ? 0.7 : 1.0;

  // 分号等级修正（一等 100%、二等 85%）
  const tierModifier = branch.tier === 1 ? 1.0 : 0.85;

  // 高能高忠伙友额外加成
  const hasStarClerk = stationedClerks.some(s => s.ability > 80 && s.loyalty > 70);
  const starBonus = hasStarClerk ? 1.08 : 1.0;

  const expansion = state.annualDirective === 'expand' ? 1.15 : 1;
  const seasonFactor = [1.05, .9, 1.25, 1.1][state.date.season - 1];
  const fee = branchId === 'hankou' ? state.pricing.hankouFee : state.pricing.zhangjiakouFee;
  const feeDemand = Math.max(.2, Math.min(1.5, Math.pow(3 / Math.max(fee, 1.5), .65)));
  const volume = baseVolume * reputationMultiplier * staffModifier * statusModifier * tierModifier * starBonus * expansion * seasonFactor * feeDemand * (1 + state.marketBoost) * (state.difficulty === 'hard' ? .85 : 1);
  return Math.round(randomVariance(volume, 0.15));
}

/**
 * 计算汇兑收入
 * 收入 = 业务量 × 汇费率
 * @param volume 已计算好的业务量（避免重复随机）
 */
function calcRemittanceIncome(
  state: GameState,
  branchId: 'hankou' | 'zhangjiakou',
  volume: number
): number {
  const feeRate = branchId === 'hankou'
    ? state.pricing.hankouFee / 100
    : state.pricing.zhangjiakouFee / 100;

  return Math.round(volume * feeRate);
}

// ---- 存银业务 ----

/**
 * 计算存银利息支出
 *
 * 仅对外部储户存款计付利息，票号自有资金不计息。
 * 外部存款通过事件/决策/信誉变动增减。
 */
function calcDepositExpense(state: GameState): number {
  const externalDeposits = state.resources.silver.externalDeposits;

  // 季度利息支出（年利率 × 1/4）
  const quarterlyRate = state.pricing.depositRate / 100 / 4;
  const expense = Math.round(externalDeposits * quarterlyRate);

  return -expense; // 负值表示支出
}

// ---- 放款业务 ----

/**
 * 计算放款利息收入
 *
 * 放款受限于：准备金率、季度放款上限、各分号可放额度
 */
function calcLoanInterest(state: GameState): number {
  // 实际放款量 = min(可放额度, 放款上限, 准备金安全量)
  const lendableFromHQ = Math.max(0, state.resources.silver.headquarters * (1 - 0.20)); // 总号留 20%
  const lendableFromBranches =
    Math.max(0, state.resources.silver.hankou * 0.3) +
    Math.max(0, state.resources.silver.zhangjiakou * 0.3);

  const totalLendable = lendableFromHQ + lendableFromBranches;
  const actualLoaned = Math.min(totalLendable, state.pricing.loanLimit);

  // 放款利率一般是存款利率的 3~5 倍
  const loanRate = Math.max(state.pricing.depositRate * 5, 10) * (state.date.season === 1 ? 1.10 : 1); // 最低 10% 年利率
  const quarterlyRate = loanRate / 100 / 4;

  return Math.round(actualLoaned * quarterlyRate);
}

// ---- 支出项 ----

/**
 * 计算季度运营支出
 * - 伙友薪资（月薪 × 3 个月 × 人数）
 * - 巡查成本（若有）
 * - 杂项开销
 */
function calcOperatingExpenses(state: GameState): number {
  // 伙友薪资
  let salaryTotal = 0;
  for (const staff of state.staff) {
    salaryTotal += (MONTHLY_SALARY[staff.role] || 5) * 3;
  }

  // 分号运营费（每分号每季 500 两）
  const branchOps = 2 * 500; // 汉口 + 张家口

  // 总号日常开销 800 两
  const hqOps = 800;

  return -(salaryTotal + branchOps + hqOps);
}

// ---- 主入口：模拟一季度 ----

export interface SimulationResult {
  /** 汉口汇兑业务量 */
  hankouVolume: number;
  /** 汉口汇费收入 */
  hankouRemittance: number;
  /** 张家口汇兑业务量 */
  zhangjiakouVolume: number;
  /** 张家口汇费收入 */
  zhangjiakouRemittance: number;
  /** 季度收支明细 */
  income: SeasonIncome;
  /** 信誉变动 */
  reputationChange: number;
  /** 新在途银 */
  newInTransit: number;
}

/**
 * 执行一季经济模拟
 *
 * 这是游戏核心经济循环，纯函数，不修改传入的 state
 */
export function simulateSeason(state: GameState): SimulationResult {
  // 1. 汇兑业务（volume 仅计算一次，传入 calcRemittanceIncome 避免双重随机）
  const hankouVolume = calcBranchRemittanceVolume(state, 'hankou');
  const hankouRemittance = calcRemittanceIncome(state, 'hankou', hankouVolume);
  const zhangjiakouVolume = calcBranchRemittanceVolume(state, 'zhangjiakou');
  const zhangjiakouRemittance = calcRemittanceIncome(state, 'zhangjiakou', zhangjiakouVolume);
  const remittanceIncome = hankouRemittance + zhangjiakouRemittance;

  // 2. 存银支出
  const depositExpense = calcDepositExpense(state);

  // 3. 放款收入
  const loanInterest = calcLoanInterest(state);

  // 4. 运营支出
  const baseExpenses = calcOperatingExpenses(state);
  const otherExpenses = Math.round(baseExpenses * (state.difficulty === 'hard' ? 1.15 : 1) * (state.annualDirective === 'expand' ? 1.2 : state.annualDirective === 'consolidate' ? .9 : 1)) - (state.emergencyLoan > 0 ? 3000 : 0);

  // 5. 在途银变动（基于汇兑业务量，10% 在途中）
  const newInTransit = 0;

  const income: SeasonIncome = {
    remittanceIncome,
    depositExpense,
    loanInterest,
    otherExpenses,
    netIncome: 0,
  };
  income.netIncome = income.remittanceIncome + income.depositExpense + income.loanInterest + income.otherExpenses;

  // 6. 信誉变动
  const reputationChange = calcSeasonalReputationChange(state);

  return {
    hankouVolume,
    hankouRemittance,
    zhangjiakouVolume,
    zhangjiakouRemittance,
    income,
    reputationChange,
    newInTransit,
  };
}

/**
 * 将模拟结果应用到 GameState
 * 返回新的 GameState（不修改原对象）
 * @param fundTransfers 本季的定向调拨列表（从 inTransit 中向目标送达，优先于通用到账）
 */
export function applySimulation(state: GameState, result: SimulationResult): GameState {
  const { income } = result;
  let next: GameState = {
    ...state,
    branches: {
      hankou: { ...state.branches.hankou, businessVolume: result.hankouVolume },
      zhangjiakou: { ...state.branches.zhangjiakou, businessVolume: result.zhangjiakouVolume },
    },
    resources: { ...state.resources, silver: { ...state.resources.silver } },
  };
  const silver = next.resources.silver;
  const totalIncome = income.remittanceIncome + income.loanInterest;
  // 使用整两分配，尾差留在总号。亏损由可用现银支付，不生成负库银。
  silver.hankou += Math.round(totalIncome * .35);
  silver.zhangjiakou += Math.round(totalIncome * .30);
  silver.headquarters += totalIncome - Math.round(totalIncome * .35) - Math.round(totalIncome * .30);
  let remaining = -income.depositExpense - income.otherExpenses;
  const accounts: Exclude<CashAccount, 'inTransit'>[] = ['headquarters', 'hankou', 'zhangjiakou'];
  for (const account of accounts) {
    const paid = Math.min(remaining, silver[account]);
    silver[account] -= paid;
    remaining -= paid;
  }
  const incurredDebt = remaining;
  next.operatingDebt += incurredDebt;
  if (incurredDebt > 0) next.riskThisQuarter = true;
  next = recordCash(state, refreshTotalSilver(next), 'operations', '季度汇费、利息与运营支出', income.netIncome, state.date, { revenue: totalIncome, expense: -income.depositExpense - income.otherExpenses });
  if (state.operatingDebt > 0) {
    const paid = Math.min(state.operatingDebt, next.resources.silver.headquarters);
    const before = next;
    next = refreshTotalSilver({ ...next, operatingDebt: next.operatingDebt - paid,
      resources: { ...next.resources, silver: { ...next.resources.silver, headquarters: next.resources.silver.headquarters - paid } } });
    next = recordCash(before, next, 'capital', '偿还运营欠款', 0);
  }

  // 定向调拨于下一季抵达，旧档中未分配的在途银继续按旧规则到账。
  const beforeTransfer = next;
  const transfers = next.transferOrders.map(order => ({ ...order }));
  const transit = { ...next.resources.silver };
  let transportLoss = 0;
  for (const order of transfers) {
    if (order.status === 'pending' && order.arrivalQuarter <= state.completedQuarters + 1) {
      const available = Math.min(transit.inTransit, order.amount);
      transit.inTransit -= available;
      const lost = Math.min(available, state.summerPrecaution ? Math.round((order.lost ?? 0) * .5) : (order.lost ?? 0));
      transit[order.target] += available - lost;
      transportLoss += lost;
      order.status = 'arrived';
    }
  }
  const reserved = transfers.filter(o => o.status === 'pending').reduce((sum, o) => sum + o.amount, 0);
  const generalArrival = Math.round(Math.max(0, transit.inTransit - reserved) * IN_TRANSIT_ARRIVAL_RATE);
  transit.inTransit -= generalArrival;
  transit.hankou += Math.round(generalArrival * .35);
  transit.zhangjiakou += Math.round(generalArrival * .30);
  transit.headquarters += generalArrival - Math.round(generalArrival * .35) - Math.round(generalArrival * .30);
  next = recordCash(beforeTransfer, refreshTotalSilver({ ...next, transferOrders: transfers, resources: { ...next.resources, silver: transit } }), 'transfer', '在途银抵达' + (transportLoss ? '，途中损失 ' + transportLoss + ' 两' : ''), -transportLoss);
  if (transportLoss) next.riskThisQuarter = true;

  if (next.guildDebt > 0 && state.completedQuarters >= next.guildDebtDue) {
    const before = next;
    const repayment = Math.min(next.guildDebt, next.resources.silver.hankou);
    next = refreshTotalSilver({ ...next, guildDebt: next.guildDebt - repayment,
      resources: { ...next.resources, silver: { ...next.resources.silver, hankou: next.resources.silver.hankou - repayment } } });
    next = recordCash(before, next, 'capital', '偿还商帮担保本金', 0);
    if (next.guildDebt > 0) {
      next.riskThisQuarter = true;
      next.resources = { ...next.resources, reputation: clamp(next.resources.reputation - 5, 0, 100) };
      next.logs = ['商帮担保未按期还清，信誉 -5。', ...next.logs].slice(0, 50);
    }
  }
  const reputationChange = result.reputationChange + (state.annualDirective === 'reputation' ? 2 : 0) - (incurredDebt > 0 ? 5 : 0);
  next.resources = { ...next.resources, reputation: clamp(next.resources.reputation + reputationChange, 0, 100) };
  next.resources.silver = { ...next.resources.silver, externalDeposits: Math.max(10000, Math.round(state.resources.silver.externalDeposits *
    (reputationChange > 0 ? 1 + DEPOSIT_GROWTH_RATE : reputationChange < 0 ? 1 - DEPOSIT_DECLINE_RATE : 1))) };
  next.cipher = { ...state.cipher, monthsUsed: state.cipher.monthsUsed + 3 };
  const graduates: number[] = [];
  next.staff = state.staff.map(staff => {
    const trained = staff.monthsTrained + 3;
    if (staff.role === 'apprentice' && trained >= 36) {
      graduates.push(staff.id);
      const ability = clamp(Math.round(staff.talent * .9 + Math.floor(random() * 16) - 5), 10, 100);
      return { ...staff, role: 'clerk', monthsTrained: trained, ability };
    }
    return { ...staff, monthsTrained: trained };
  });
  for (const traitor of next.staff.filter(s => s.role === 'clerk' && s.loyalty < 30 && s.stationedAt !== null)) {
    if (random() >= (state.summerPrecaution ? .05 : .1)) continue;
    const account = traitor.stationedAt!;
    const stolen = Math.round(next.resources.silver[account] * .15);
    const before = next;
    next = refreshTotalSilver({ ...next, riskThisQuarter: true, staff: next.staff.filter(s => s.id !== traitor.id),
      resources: { ...next.resources, silver: { ...next.resources.silver, [account]: next.resources.silver[account] - stolen } },
      logs: ['「' + traitor.name + '」携款潜逃，损失 ' + stolen + ' 两。', ...next.logs].slice(0, 50) });
    next = recordCash(before, next, 'event', '伙友潜逃', -stolen);
    break;
  }
  const periodEntries = next.financialEntries.filter(e => e.year === state.date.year && e.season === state.date.season);
  const cashChange = periodEntries.reduce((sum, e) => sum + e.cashChange, 0);
  next.quarterlyRecords = [...next.quarterlyRecords, {
    year: state.date.year, season: state.date.season, beginning: next.resources.silver.totalSilver - cashChange,
    ending: next.resources.silver.totalSilver, hankouVolume: result.hankouVolume, zhangjiakouVolume: result.zhangjiakouVolume,
    hankouRevenue: result.hankouRemittance, zhangjiakouRevenue: result.zhangjiakouRemittance, loanInterest: income.loanInterest,
    depositExpense: income.depositExpense, operatingExpense: income.otherExpenses,
    netIncome: periodEntries.reduce((sum, e) => sum + e.profit, 0), risk: next.riskThisQuarter, graduates,
  }];
  next.riskThisQuarter = false;
  next.date = { year: state.date.year + (state.date.season === 4 ? 1 : 0), season: (state.date.season % 4 + 1) as GameState['date']['season'], day: 1 };
  const netStr = income.netIncome >= 0 ? '盈 ' + income.netIncome : '亏 ' + Math.abs(income.netIncome);
  next.logs = [
    state.date.year + '年' + ['', '春', '夏', '秋', '冬'][state.date.season] + '季终——汇兑 ' + (result.hankouVolume + result.zhangjiakouVolume).toLocaleString() + ' 两，' + netStr + ' 两',
    ...next.logs,
  ].slice(0, 50);
  return refreshTotalSilver(next);
}
