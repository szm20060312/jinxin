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

function normalizeLegacyMoney(state: GameState): GameState {
  const accounts = ['headquarters', 'hankou', 'zhangjiakou', 'inTransit'] as const;
  const silver = { ...state.resources.silver };
  const originalTotal = accounts.reduce((sum, account) => sum + silver[account], 0);
  const order = [...accounts].sort((a, b) => (silver[b] - Math.floor(silver[b])) - (silver[a] - Math.floor(silver[a])));
  for (const account of accounts) silver[account] = Math.floor(silver[account]);
  const remainder = Math.round(originalTotal) - accounts.reduce((sum, account) => sum + silver[account], 0);
  for (let i = 0; i < remainder; i++) silver[order[i]]++;
  silver.externalDeposits = Math.round(silver.externalDeposits);
  return refreshTotalSilver({ ...state, resources: { ...state.resources, silver } });
}

export function parseSave(raw: string, signature?: string | null): LoadResult {
  try {
    const save = JSON.parse(raw) as SaveData & { secureVersion?: boolean; signature?: string; rulesVersion?: string };
    if (!['0.1.0', '1.0.0', SAVE_VERSION].includes(save.version)) return { kind: 'blocked', raw, reason: '存档版本暂不支持。' };
    const state = save.state;
    if (!validateState(state)) return { kind: 'blocked', raw, reason: '存档结构或数值异常。' };
    const legacy = save.version !== SAVE_VERSION;
    const unsignedLegacy = save.version === '0.1.0';
    if (unsignedLegacy && save.secureVersion && signature && signature !== generateSaveSignature(state)) {
      return { kind: 'blocked', raw, reason: '旧存档校验失败，请导出原件。' };
    }
    if (!unsignedLegacy && (!save.signature || save.signature !== generateSaveSignature(state))) {
      return { kind: 'blocked', raw, reason: '存档校验失败。' };
    }
    if (!unsignedLegacy) {
      if (!state.gameId || !Number.isInteger(state.revision) || !Number.isInteger(state.completedQuarters) ||
          !Number.isInteger(state.randomSeed) || !Array.isArray(state.eventQueue) || !state.selections ||
          !Array.isArray(state.annualHistory)) return { kind: 'blocked', raw, reason: '存档缺少经营记录。' };
      const defaults = createInitialState(state.difficulty, state.randomSeed, state.gameId);
      const migrated = refreshTotalSilver({
        ...defaults, ...state,
        historyStartQuarter: state.historyStartQuarter ?? state.completedQuarters,
      });
      if (!Array.isArray(migrated.financialEntries) || !Array.isArray(migrated.quarterlyRecords) ||
          !Array.isArray(migrated.transferOrders)) return { kind: 'blocked', raw, reason: '存档账务记录异常。' };
      return { kind: 'ready', state: legacy ? normalizeLegacyMoney(migrated) : migrated, raw, legacy };
    }
    const seed = legacySeed(raw);
    const defaults = createInitialState(state.difficulty, seed, 'legacy-' + seed);
    const oldAnnual = state.phase === 'annual' && state.annualLedger;
    const completedQuarters = (state.date.year - 1808) * 4 + state.date.season - 1;
    // 旧版年终进度未持久化，无法可靠确定哪些费用已扣，保留原档并停止重复入账。
    const unknownEvent = state.phase === 'event' && !state.eventQueue?.length;
    if (oldAnnual || state.phase === 'simulating' || unknownEvent) {
      return { kind: 'blocked', raw, reason: '旧存档缺少年终、模拟或事件处理步骤。可保留原档并从当前余额继续。' };
    }
    const migrated = refreshTotalSilver({
      ...defaults, ...state, gameId: defaults.gameId, revision: 0, randomSeed: seed, completedQuarters,
      annualLedger: null, annualHistory: [], historyStartQuarter: completedQuarters, selections: {}, pendingDecisions: [], eventQueue: state.phase === 'event' ? state.eventQueue : [],
      eventReturn: 'morning', annualStep: 1, auditResults: {}, staffChoices: {}, recruitmentCandidate: null,
      guideCompleted: true, triggeredEventIds: state.triggeredEventIds ?? [], unlockedAchievements: state.unlockedAchievements ?? [],
    });
    return { kind: 'ready', state: normalizeLegacyMoney(migrated), raw, legacy };
  } catch {
    return { kind: 'blocked', raw, reason: '存档无法解析。' };
  }
}

export function readSave(username: string, storage: Storage = localStorage): LoadResult {
  try {
    const key = saveKey(username);
    let raw = storage.getItem(key);
    if (raw === null) {
      const aliases = Array.from({ length: storage.length }, (_, i) => storage.key(i))
        .filter((candidate): candidate is string => !!candidate && candidate !== key && candidate.toLowerCase() === key.toLowerCase());
      if (aliases.length > 1) return { kind: 'blocked', raw: null, reason: '发现多个大小写不同的旧存档，请先导出对应旧档。' };
      if (aliases.length === 1) {
        const alias = aliases[0];
        const candidate = storage.getItem(alias)!;
        const signature = storage.getItem(alias + '_sig');
        if (parseSave(candidate, signature).kind === 'ready') {
          if (signature) storage.setItem(key + '_sig', signature);
          storage.setItem(key, candidate);
          raw = candidate;
        } else return { kind: 'blocked', raw: candidate, reason: '旧名号存档无法恢复，请导出原件。' };
      }
    }
    if (raw == null) return { kind: 'missing', raw: null };
    try {
      const owner = JSON.parse(raw).username;
      if (typeof owner === 'string' && owner.toLowerCase() !== username.toLowerCase()) return { kind: 'blocked', raw, reason: '存档归属不一致。' };
    } catch { /* parseSave 返回结构错误 */ }
    return parseSave(raw, storage.getItem(key + '_sig'));
  } catch {
    return { kind: 'blocked', raw: null, reason: '无法读取本地存储。' };
  }
}

export function writeSave(username: string, state: GameState, expectedRaw: string | null, storage: Storage = localStorage): string {
  const key = saveKey(username);
  if (storage.getItem(key) !== expectedRaw) throw new Error('存档已被其他页面更新，请刷新后继续。');
  if (expectedRaw !== null) {
    const previous = JSON.parse(expectedRaw);
    if (previous.version !== SAVE_VERSION) {
      const backup = key + '_backup_' + previous.version;
      if (!storage.getItem(backup)) {
        storage.setItem(backup, expectedRaw);
        const sig = storage.getItem(key + '_sig');
        if (sig) storage.setItem(backup + '_sig', sig);
      }
      if (previous.version === '0.1.0' && !storage.getItem(key + '_legacy')) storage.setItem(key + '_legacy', expectedRaw);
    }
  }
  const raw = serializeSave(username, state);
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
  if (data.version !== '0.1.0' || !validateState(data.state) || !['annual', 'simulating', 'event'].includes(data.state.phase)) {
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

export function serializeSave(username: string, state: GameState): string {
  return JSON.stringify({ version: SAVE_VERSION, rulesVersion: '1.2', username, savedAt: new Date().toISOString(), state, signature: generateSaveSignature(state) });
}

export function importSave(username: string, raw: string, storage: Storage = localStorage): void {
  const loaded = parseSave(raw);
  if (loaded.kind !== 'ready') throw new Error(loaded.kind === 'blocked' ? loaded.reason : '存档为空。');
  const data = JSON.parse(raw) as { username?: string };
  if (data.username && data.username.toLowerCase() !== username.toLowerCase()) throw new Error('该存档属于其他大掌柜。');
  const key = saveKey(username);
  const current = storage.getItem(key);
  if (current !== null) {
    storage.setItem(key + '_previous', current);
    const sig = storage.getItem(key + '_sig');
    if (sig) storage.setItem(key + '_previous_sig', sig);
  }
  storage.setItem(key, serializeSave(username, loaded.state));
}

export function exportSave(raw: string, filename = 'jinxin-save.json'): void {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
