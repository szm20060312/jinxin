// ============================================================
// Confirm 确认弹窗 —— 《晋·信》
//
// 替代原生 confirm()，提供一致的古风视觉
// ============================================================

import { useState, useCallback, useEffect, useRef } from 'react';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface ConfirmState extends ConfirmOptions {
  id: number;
  resolve: (value: boolean) => void;
}

let confirmId = 0;

// 全局单例（export 给非 React 上下文使用）
let globalSetState: ((opts: ConfirmOptions) => Promise<boolean>) | null = null;

/**
 * 命令式调用确认弹窗（可在任何地方使用）
 * @returns true = 确认, false = 取消
 */
export async function showConfirm(opts: ConfirmOptions): Promise<boolean> {
  if (!globalSetState) {
    console.warn('ConfirmProvider 未挂载');
    return false;
  }
  return globalSetState(opts);
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ConfirmState | null>(null);
  const pending = useRef<ConfirmState | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const show = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return new Promise(resolve => {
      const id = ++confirmId;
      pending.current?.resolve(false);
      pending.current = { id, ...opts, resolve };
      setState(pending.current);
    });
  }, []);

  // BUG-020 修复：在 effect 中注册全局，避免 render 阶段副作用
  useEffect(() => {
    globalSetState = show;
    return () => { globalSetState = null; pending.current?.resolve(false); pending.current = null; };
  }, [show]);

  const close = useCallback((accepted: boolean) => {
    pending.current?.resolve(accepted);
    pending.current = null;
    setState(null);
  }, []);
  const handleConfirm = () => close(true);
  const handleCancel = () => close(false);

  useEffect(() => {
    if (!state) return;
    const previous = document.activeElement as HTMLElement | null;
    const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button');
    buttons?.[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(false); }
      if (event.key === 'Tab' && buttons?.length) {
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [state, close]);

  return (
    <>
      {children}
      {state && (
        <div className="confirm-overlay" onClick={handleCancel}>
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="confirm-dialog" onClick={e => e.stopPropagation()}>
            <div className="confirm-dialog__icon">
              {state.danger ? '⚠️' : '📋'}
            </div>
            <h3 id="confirm-title" className="confirm-dialog__title">{state.title}</h3>
            <p className="confirm-dialog__message">{state.message}</p>
            <div className="confirm-dialog__actions">
              <button className="btn" onClick={handleCancel}>
                {state.cancelText || '取消'}
              </button>
              <button
                className={`btn ${state.danger ? 'btn--danger' : 'btn--primary'}`}
                onClick={handleConfirm}
              >
                {state.confirmText || '确认'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
