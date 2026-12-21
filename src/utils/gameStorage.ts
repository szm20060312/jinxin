import type { GameState, SaveData } from '../types';
import { SAVE_VERSION } from '../data/constants';
import { createInitialState, refreshTotalSilver } from '../engine/gameState';
import { generateSaveSignature } from './saveSecurity';

export type LoadResult =
  | { kind: 'missing'; raw: null }
  | { kind: 'ready'; state: GameState; raw: string; legacy: boolean }
  | { kind: 'blocked'; reason: string; raw: string | null };

export function saveKey(username: string): string {
  return 'jinxin_save_' + username;
}

function legacySeed(value: string): number {
  let hash = 2166136261;
  for (const ch of value) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function validateState(state: GameState): boolean {
  if (!state || !state.date || !state.resources?.silver || !state.branches?.hankou ||
      !state.branches?.zhangjiakou || !Array.isArray(state.staff) || !state.pricing || !state.cipher) return false;
  const date = state.date;
  if (!Number.isInteger(date.year) || date.year < 1808 || ![1, 2, 3, 4].includes(date.season) ||
      !Number.isInteger(date.day) || date.day < 1 || date.day > 90 ||
      !['morning', 'quarterly', 'annual', 'simulating', 'event', 'game_over'].includes(state.phase)) return false;
  const silver = state.resources.silver;
  if (![silver.headquarters, silver.hankou, silver.zhangjiakou, silver.inTransit, silver.externalDeposits].every(v => Number.isFinite(v) && v >= 0)) return false;
  if (!Number.isFinite(state.resources.reputation) || !state.resources.connections ||
      !Object.values(state.resources.connections).every(v => Number.isFinite(v)) ||
      !Array.isArray(state.logs) || !state.staff.every(s => Number.isInteger(s.id) && typeof s.name === 'string' && Number.isFinite(s.loyalty))) return false;
  return ['normal', 'hard'].includes(state.difficulty);
}

export function parseSave(raw: string, signature?: string | null): LoadResult {
  try {
    const save = JSON.parse(raw) as SaveData & { secureVersion?: boolean; signature?: string; rulesVersion?: string };
    if (!['0.1.0', SAVE_VERSION].includes(save.version)) return { kind: 'blocked', raw, reason: '存档版本暂不支持。' };
    const state = save.state;
    if (!validateState(state)) return { kind: 'blocked', raw, reason: '存档结构或数值异常。' };
    const legacy = save.version === '0.1.0';
    if (legacy && save.secureVersion && signature && signature !== generateSaveSignature(state)) {
      return { kind: 'blocked', raw, reason: '旧存档校验失败，请导出原件。' };
    }
    if (!legacy && (!save.signature || save.signature !== generateSaveSignature(state))) {
      return { kind: 'blocked', raw, reason: '存档校验失败。' };
    }
    if (!legacy) {
      if (!state.gameId || !Number.isInteger(state.revision) || !Number.isInteger(state.completedQuarters) ||
          !Number.isInteger(state.randomSeed) || !Array.isArray(state.eventQueue) || !state.selections ||
          !Array.isArray(state.annualHistory)) return { kind: 'blocked', raw, reason: '存档缺少经营记录。' };
      return { kind: 'ready', state: refreshTotalSilver(state), raw, legacy };
    }
    const seed = legacySeed(raw);
    const defaults = createInitialState(state.difficulty, seed, 'legacy-' + seed);
    const oldAnnual = state.phase === 'annual' && state.annualLedger;
    const completedQuarters = (state.date.year - 1808) * 4 + state.date.season - 1;
    // 旧版年终进度未持久化，无法可靠确定哪些费用已扣，保留原档并停止重复入账。
    if (oldAnnual || state.phase === 'simulating') {
      return { kind: 'blocked', raw, reason: '旧存档位于未记录结算步骤的年终或模拟中。可保留原档并从当前余额继续。' };
    }
    const migrated = refreshTotalSilver({
      ...defaults, ...state, gameId: defaults.gameId, revision: 0, randomSeed: seed, completedQuarters,
      annualLedger: null, annualHistory: [], selections: {}, pendingDecisions: [], eventQueue: [],
      eventReturn: 'morning', annualStep: 1, auditResults: {}, staffChoices: {}, recruitmentCandidate: null,
      guideCompleted: true, triggeredEventIds: state.triggeredEventIds ?? [], unlockedAchievements: state.unlockedAchievements ?? [],
    });
    return { kind: 'ready', state: migrated, raw, legacy };
  } catch {
    return { kind: 'blocked', raw, reason: '存档无法解析。' };
  }
}

export function readSave(username: string, storage: Storage = localStorage): LoadResult {
  try {
    const key = saveKey(username);
    const raw = storage.getItem(key);
    return raw == null ? { kind: 'missing', raw: null } : parseSave(raw, storage.getItem(key + '_sig'));
  } catch {
    return { kind: 'blocked', raw: null, reason: '无法读取本地存储。' };
  }
}

export function writeSave(username: string, state: GameState, expectedRaw: string | null, storage: Storage = localStorage): string {
  const key = saveKey(username);
  if (storage.getItem(key) !== expectedRaw) throw new Error('存档已被其他页面更新，请刷新后继续。');
  if (expectedRaw !== null && !storage.getItem(key + '_legacy')) {
    const previous = JSON.parse(expectedRaw);
    if (previous.version === '0.1.0') {
      storage.setItem(key + '_legacy', expectedRaw);
      const sig = storage.getItem(key + '_sig');
      if (sig) storage.setItem(key + '_legacy_sig', sig);
    }
  }
  const raw = JSON.stringify({ version: SAVE_VERSION, rulesVersion: '1.1', savedAt: new Date().toISOString(), state, signature: generateSaveSignature(state) });
  if (parseSave(raw).kind !== 'ready') throw new Error('新存档校验失败。');
  storage.setItem(key, raw);
  return raw;
}

export function archiveSave(username: string, storage: Storage = localStorage): void {
  const key = saveKey(username);
  const raw = storage.getItem(key);
  if (raw !== null) {
    storage.setItem(key + '_previous', raw);
    const sig = storage.getItem(key + '_sig');
    if (sig) storage.setItem(key + '_previous_sig', sig);
    storage.removeItem(key);
    storage.removeItem(key + '_sig');
  }
}

export function recoverLegacy(username: string, raw: string, storage: Storage = localStorage): void {
  const data = JSON.parse(raw) as SaveData;
  if (data.version !== '0.1.0' || !validateState(data.state) || !['annual', 'simulating'].includes(data.state.phase)) {
    throw new Error('此存档无法从当前余额恢复。');
  }
  const key = saveKey(username);
  if (storage.getItem(key) !== raw) throw new Error('存档已更新，请刷新。');
  storage.setItem(key + '_legacy', raw);
  data.state.phase = 'morning';
  data.state.annualLedger = null;
  data.state.logs = ['旧存档恢复：已保留当前余额，跳过无法确认的结算步骤。', ...data.state.logs];
  storage.setItem(key, JSON.stringify({ ...data, secureVersion: false }));
}

export function exportSave(raw: string, filename = 'jinxin-save.json'): void {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
