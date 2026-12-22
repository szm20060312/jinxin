import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { GameState } from '../types';
import { applyCommand, submitCommand, type GameCommand } from '../engine/commands';
import { exportSave, saveKey, serializeSave, writeSave } from '../utils/gameStorage';

interface GameContextValue {
  state: GameState;
  execute: (command: GameCommand) => boolean;
  save: () => boolean;
  saveError: string | null;
  writable: boolean;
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
  const active = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [writable, setWritable] = useState(false);
  const [initializing, setInitializing] = useState(true);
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
    let mounted = true;
    let release: (() => void) | undefined;
    const start = () => {
      if (!mounted) return;
      active.current = true;
      setWritable(true);
      save();
      setInitializing(false);
    };
    // 延迟到 effect 初始化之后，StrictMode 的试挂载会取消首次请求。
    const timer = window.setTimeout(() => {
      if (!mounted) return;
      if (!navigator.locks) { start(); return; }
      void navigator.locks.request('jinxin-game-' + username.toLowerCase(), { ifAvailable: true }, async lock => {
        if (!mounted) return;
        if (!lock) {
          setSaveError('此账号已在其他页面经营。关闭另一页面后刷新即可继续。');
          setInitializing(false);
          return;
        }
        await new Promise<void>(resolve => {
          release = resolve;
          start();
        });
      }).catch(() => { if (mounted) start(); });
    }, 0);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      active.current = false;
      release?.();
    };
  }, []);

  const execute = (command: GameCommand) => {
    if (!active.current) return false;
    try {
      if (localStorage.getItem(saveKey(username)) !== stored.current) {
        setSaveError('另一页面已更新存档，请刷新后继续。');
        return false;
      }
    } catch { setSaveError('无法读取本地存储，请导出当前进度。'); return false; }
    const request = { id: state.gameId + '-' + state.revision + '-' + JSON.stringify(command),
      gameId: state.gameId, expectedRevision: state.revision, command };
    const result = submitCommand(current.current, request);
    if (!result.ok) {
      setSaveError(result.error);
      return false;
    }
    if (result.state === current.current) return true;
    current.current = result.state;
    setState(result.state);
    save();
    return true;
  };

  if (initializing) return React.createElement('div', { role: 'status', className: 'empty-state' }, '正在恢复经营进度……');

  return React.createElement(GameContext.Provider, {
    value: { state, execute, save, saveError, writable, exportCurrent: () => exportSave(serializeSave(username, current.current)) },
  }, children);
}

export function useGameState(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGameState 必须在 GameProvider 内部使用');
  return ctx;
}
