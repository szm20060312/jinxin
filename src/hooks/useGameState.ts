import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { GameState } from '../types';
import { applyCommand, type GameCommand } from '../engine/commands';
import { exportSave, saveKey, serializeSave, writeSave } from '../utils/gameStorage';

interface GameContextValue {
  state: GameState;
  execute: (command: GameCommand) => boolean;
  save: () => boolean;
  saveError: string | null;
  exportCurrent: () => void;
}

const GameContext = createContext<GameContextValue | null>(null);

export function GameProvider({ username, initial, raw, children }: {
  username: string; initial: GameState; raw: string | null; children: React.ReactNode;
}) {
  const [state, setState] = useState(() => {
    const result = applyCommand(initial, { type: 'prepare' });
    return result.ok ? result.state : initial;
  });
  const current = useRef(state);
  const stored = useRef(raw);
  const active = useRef(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const save = () => {
    if (!active.current) return false;
    try {
      stored.current = writeSave(username, current.current, stored.current);
      setSaveError(null);
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '存档失败');
      return false;
    }
  };

  useEffect(() => {
    active.current = true;
    save();
    return () => { active.current = false; };
    // 初次挂载时保存恢复后的快照，后续由命令提交。
  }, []);

  const execute = (command: GameCommand) => {
    if (!active.current || current.current.revision !== state.revision) return false;
    try {
      if (localStorage.getItem(saveKey(username)) !== stored.current) {
        setSaveError('另一页面已更新存档，请刷新后继续。');
        return false;
      }
    } catch { setSaveError('无法读取本地存储，请导出当前进度。'); return false; }
    const result = applyCommand(current.current, command);
    if (!result.ok) {
      setSaveError(result.error);
      return false;
    }
    current.current = result.state;
    setState(result.state);
    save();
    return true;
  };

  return React.createElement(GameContext.Provider, {
    value: { state, execute, save, saveError, exportCurrent: () => exportSave(serializeSave(username, current.current)) },
  }, children);
}

export function useGameState(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGameState 必须在 GameProvider 内部使用');
  return ctx;
}
