// ============================================================
// 年终合账引擎 —— 《晋·信》
//
// 每年腊月（Q4 模拟后）触发：
// 1. 生成年度账目（分号报表 + 差异项）
// 2. 分红方案计算
// 3. 人事表现评定
// ============================================================

import type {
  GameState,
  AnnualLedger,
  BranchAnnualReport,
  LedgerDiscrepancy,
  Staff,
  BranchId,
} from '../types';
import { DIVIDEND_RATIO_OWNER, DIVIDEND_RATIO_RESERVE, DIVIDEND_RATIO_STAFF } from '../data/constants';

// ================================================================
// 1. 年度账目生成
// ================================================================

/**
 * 生成年度总账
 *
 * 根据实际季度记录与资金流水汇总当年账目。
 */
export function generateAnnualLedger(state: GameState): AnnualLedger {
  const year = state.date.year;
  const records = state.quarterlyRecords.filter(r => r.year === year);
  const entries = state.financialEntries.filter(e => e.year === year);
  const branchReports: BranchAnnualReport[] = (['hankou', 'zhangjiakou'] as const).map(branchId => {
    const revenue = records.reduce((sum, r) => sum + (branchId === 'hankou' ? r.hankouRevenue : r.zhangjiakouRevenue), 0);
    const volume = records.reduce((sum, r) => sum + (branchId === 'hankou' ? r.hankouVolume : r.zhangjiakouVolume), 0);
    return { branchId, revenue, expenses: records.length * 500, profit: revenue - records.length * 500,
      businessCount: Math.round(volume / 5000), issueCount: records.filter(r => r.risk).length };
  });
  const totalProfit = entries.reduce((sum, e) => sum + e.profit, 0);
  return { year, branchReports, totalProfit, totalLoss: Math.max(0, -totalProfit),
    complete: records.length === 4, cashChange: entries.reduce((sum, e) => sum + e.cashChange, 0),
    revenue: entries.reduce((sum, e) => sum + (e.revenue ?? Math.max(0, e.profit)), 0),
    expenses: entries.reduce((sum, e) => sum + (e.expense ?? Math.max(0, -e.profit)), 0),
    discrepancies: generateDiscrepancies(state) };

}

/** 审计线索来自当年实际分号损失或发生的业务异常。 */
function generateDiscrepancies(state: GameState): LedgerDiscrepancy[] {
  const result: LedgerDiscrepancy[] = [];
  for (const branchId of ['hankou', 'zhangjiakou'] as const) {
    const entries = state.financialEntries.filter(entry => entry.year === state.date.year &&
      entry.changes[branchId] < 0 && (entry.category === 'event' || entry.category === 'remittance'));
    if (!entries.length) continue;
    const amount = -entries.reduce((sum, entry) => sum + entry.changes[branchId], 0);
    result.push({
      branchId, amount,
      explanation: '本年分号存在临时兑付或异常支出，需核对原始流水。',
      actualReason: '查账记录：' + entries.map(entry => entry.description + '，' + (-entry.changes[branchId]).toLocaleString() + ' 两').join('；'),
    });
  }
  return result;
}

// ================================================================
// 2. 分红方案
// ================================================================

export interface DividendPlan {
  id: string;
  name: string;
  description: string;
  ownerShare: number;   // 东家得
  reserveShare: number; // 票号留
  staffShare: number;   // 伙友分
  ownerAmount: number;
  reserveAmount: number;
  staffAmount: number;
  effects: {
    connections: { owner: number };
    reputation: number;
    silver: Partial<Record<BranchId | 'headquarters', number>>;
  };
  directive: 'expand' | 'consolidate' | 'reputation';
}

/**
 * 计算三个预设分红方案
 */
export function calcDividendOptions(ledger: AnnualLedger, available = Infinity): DividendPlan[] {
  const profit = Math.max(0, Math.min(ledger.totalProfit, available));

  // 方案一：厚东家（东家70%、留存20%、伙友10%）
  const plan1: DividendPlan = {
    id: 'div_owner',
    name: '厚待东家',
    description: '东家占七成，以表忠心；伙友略少。',
    ownerShare: 0.70,
    reserveShare: 0.20,
    staffShare: 0.10,
    ownerAmount: Math.round(profit * 0.70),
    reserveAmount: Math.round(profit * 0.20),
    staffAmount: Math.round(profit * 0.10),
    effects: {
      connections: { owner: 10 },
      reputation: -1,
      silver: { headquarters: -Math.round(profit * 0.70) - Math.round(profit * 0.10) },
    },
    directive: 'expand',
  };

  // 方案二：重留存（东家50%、留存35%、伙友15%）
  const plan2: DividendPlan = {
    id: 'div_reserve',
    name: '厚积薄发',
    description: '多半留存票号作为来年资本，发展优先。',
    ownerShare: 0.50,
    reserveShare: 0.35,
    staffShare: 0.15,
    ownerAmount: Math.round(profit * 0.50),
    reserveAmount: Math.round(profit * 0.35),
    staffAmount: Math.round(profit * 0.15),
    effects: {
      connections: { owner: -2 },
      reputation: 2,
      silver: { headquarters: -Math.round(profit * 0.50) - Math.round(profit * 0.15) },
    },
    directive: 'consolidate',
  };

  // 方案三：均分红（东家60%、留存25%、伙友15%——行业惯例）
  const plan3: DividendPlan = {
    id: 'div_balanced',
    name: '号规均分',
    description: `按行规六二五均分，东家${Math.round(profit*0.6).toLocaleString()}两、留存${Math.round(profit*0.25).toLocaleString()}两、伙友花红${Math.round(profit*0.15).toLocaleString()}两。`,
    ownerShare: DIVIDEND_RATIO_OWNER,
    reserveShare: DIVIDEND_RATIO_RESERVE,
    staffShare: DIVIDEND_RATIO_STAFF,
    ownerAmount: Math.round(profit * DIVIDEND_RATIO_OWNER),
    reserveAmount: Math.round(profit * DIVIDEND_RATIO_RESERVE),
    staffAmount: Math.round(profit * DIVIDEND_RATIO_STAFF),
    effects: {
      connections: { owner: 3 },
      reputation: 1,
      silver: { headquarters: -Math.round(profit * DIVIDEND_RATIO_OWNER) - Math.round(profit * DIVIDEND_RATIO_STAFF) },
    },
    directive: 'reputation',
  };

  return [plan1, plan2, plan3].map(plan => {
    const ownerAmount = Math.round(profit * plan.ownerShare);
    const staffAmount = Math.min(profit - ownerAmount, Math.round(profit * plan.staffShare));
    const reserveAmount = profit - ownerAmount - staffAmount;
    return { ...plan, ownerAmount, staffAmount, reserveAmount, effects: { ...plan.effects, silver: { headquarters: -ownerAmount - staffAmount } } };
  });
}

// ================================================================
// 3. 人事评定
// ================================================================

export type StaffRating = 'excellent' | 'good' | 'poor';

export interface StaffReview {
  staff: Staff;
  rating: StaffRating;
  comment: string;
}

/**
 * 对所有伙友进行年度评定
 */
export function calcStaffPerformance(state: GameState): StaffReview[] {
  return state.staff.map(s => {
    const score = s.ability * 0.4 + s.loyalty * 0.4 + s.talent * 0.2;
    let rating: StaffRating;
    let comment: string;

    if (score >= 70) {
      rating = 'excellent';
      comment = s.talentBonus
        ? `表现出色，${s.talentBonus}之才名不虚传。`
        : '一年勤勉，堪当大任。';
    } else if (score >= 45) {
      rating = 'good';
      comment = '中规中矩，尚有提升空间。';
    } else {
      rating = 'poor';
      comment = '表现不佳，需多加督促。';
    }

    return { staff: s, rating, comment };
  });
}

// ================================================================
// 4. 工具函数
// ================================================================

/** 获取评定标签 */
export function getRatingLabel(rating: StaffRating): string {
  const map: Record<StaffRating, string> = { excellent: '优', good: '良', poor: '差' };
  return map[rating];
}

/** 获取评定颜色 */
export function getRatingColor(rating: StaffRating): string {
  const map: Record<StaffRating, string> = { excellent: '#1a6b3c', good: '#cc6600', poor: '#b22222' };
  return map[rating];
}

/** 获取分号名称 */
export function getBranchName(bid: BranchId): string {
  return bid === 'hankou' ? '汉口分号' : '张家口分号';
}
