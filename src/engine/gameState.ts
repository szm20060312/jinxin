// ============================================================
// 游戏状态引擎 —— 《晋·信》
//
// 负责 GameState 的创建、保存与加载
// 纯函数，不依赖 React
// ============================================================

import type { GameState, CipherState, GameOverType, Difficulty } from '../types';
import {
  START_DATE,
  INITIAL_SILVER,
  INITIAL_REPUTATION,
  INITIAL_CONNECTIONS,
  HARD_INITIAL_SILVER,
  HARD_INITIAL_REPUTATION,
  HARD_INITIAL_CONNECTIONS,
  INITIAL_PRICING,
  INITIAL_EXTERNAL_DEPOSIT_RATIO,
} from '../data/constants';
import { INITIAL_BRANCHES } from '../data/branches';
import { INITIAL_STAFF } from '../data/staff';

// ---- 创建初始状态 ----

/** 创建全新的游戏初始状态 */
export function createInitialState(difficulty: Difficulty = 'normal', seed = Math.floor(Math.random() * 4294967296), gameId: string = crypto.randomUUID()): GameState {
  const isHard = difficulty === 'hard';
  const silver = isHard ? { ...HARD_INITIAL_SILVER } : { ...INITIAL_SILVER };

  // 困难模式：汉口/张家口分号初始库银同步缩减
  // 困难模式：分号初始库银由 resources.silver 统一管理
  const branches = JSON.parse(JSON.stringify(INITIAL_BRANCHES));

  const startYear = START_DATE.year;
  const openingLog = isHard
    ? `嘉庆${startYear - 1795}年春，本号草创开张。银根吃紧，东家将信将疑——大掌柜，好自为之。`
    : `嘉庆${startYear - 1795}年春，本号正式挂牌营业。愿以信义为本，汇通天下。`;

  const initialState: GameState = {
    financialEntries: [], quarterlyRecords: [], transferOrders: [], officialRemittance: null,
    operatingDebt: 0, emergencyLoan: 0, riskThisQuarter: false, historyStartQuarter: 0, routeRisk: 'normal', quarterActions: [], marketBoost: 0, farmLoan: null, summerPrecaution: false, guildDebt: 0, guildDebtDue: 0,
    gameId, revision: 0, committedCommandId: null, randomSeed: seed, completedQuarters: 0,
    selections: {}, eventReturn: 'morning', annualStep: 1,
    auditResults: {}, annualHistory: [], staffChoices: {}, recruitmentCandidate: null,
    guideCompleted: false, lastGuaranteeSeason: 0,
    date: { ...START_DATE },
    resources: {
      silver: { ...silver, totalSilver: computeTotalSilver(silver), externalDeposits: Math.round(computeTotalSilver(silver) * INITIAL_EXTERNAL_DEPOSIT_RATIO) },
      reputation: isHard ? HARD_INITIAL_REPUTATION : INITIAL_REPUTATION,
      connections: isHard ? { ...HARD_INITIAL_CONNECTIONS } : { ...INITIAL_CONNECTIONS },
    },
    branches,
    staff: JSON.parse(JSON.stringify(INITIAL_STAFF)),
    pricing: { ...INITIAL_PRICING },
    cipher: createInitialCipher(),
    eventQueue: [],
    triggeredEventIds: [],
    lastBanquetSeason: 0,
    ownerBailoutUsed: false,
    unlockedAchievements: [],
    annualDirective: null,
    morningBriefs: [],
    pendingDecisions: [],
    annualLedger: null,
    logs: [openingLog],
    phase: 'morning',
    endingType: null,
    difficulty,
  };

  return refreshTotalSilver(initialState);
}

/** 计算总银两（各库 + 在途） */
function computeTotalSilver(silver: { headquarters: number; hankou: number; zhangjiakou: number; inTransit: number }): number {
  return silver.headquarters + silver.hankou + silver.zhangjiakou + silver.inTransit;
}

/** 刷新 totalSilver 计算值（纯函数，返回新对象） */
export function refreshTotalSilver(state: GameState): GameState {
  return {
    ...state,
    branches: {
      hankou: { ...state.branches.hankou, silver: state.resources.silver.hankou },
      zhangjiakou: { ...state.branches.zhangjiakou, silver: state.resources.silver.zhangjiakou },
    },
    resources: {
      ...state.resources,
      silver: {
        ...state.resources.silver,
        totalSilver: computeTotalSilver(state.resources.silver),
      },
    },
  };
}

/** 创建初始密押状态 */
function createInitialCipher(): CipherState {
  return {
    current: 'basic',
    monthsUsed: 0,
  };
}


/** 净自有银排除仍须偿还的短期融资及欠款。 */
export function ownedSilver(state: GameState): number {
  return state.resources.silver.totalSilver - state.emergencyLoan - state.guildDebt - state.operatingDebt;
}

export function eligibleEndings(state: GameState): GameOverType[] {
  if (state.resources.reputation <= 0) return ['disgraced'];
  if (state.resources.silver.totalSilver <= 0) return ['bankrupt'];
  const endings: GameOverType[] = ['early_exit'];
  if (state.completedQuarters >= 20) endings.push('steady_hand');
  if (state.completedQuarters >= 28 && ownedSilver(state) >= 1_200_000) endings.push('golden_age');
  if (state.completedQuarters >= 28 && state.resources.reputation >= 85 &&
      state.phase === 'annual' && state.annualStep === 4) endings.push('graceful_exit');
  return endings;
}

export function determineEnding(state: GameState): GameOverType {
  const endings = eligibleEndings(state);
  return endings.includes('golden_age') ? 'golden_age' : endings.includes('steady_hand') ? 'steady_hand' : endings[0];
}
