// ============================================================
// Auth Hook —— 《晋·信》
// 纯云端认证（Edge Functions + KV Storage + PBKDF2）
// ============================================================

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import {
  getCurrentUser,
  cloudRegister,
  cloudLogin,
  cloudLogout, cloudSession, clearSession, getSessionToken,
} from '../utils/accountManager';
import { audioManager } from '../utils/audioManager';

export interface AuthContextValue {
  user: string | null;
  login: (username: string, password: string) => Promise<{ success: true } | { success: false; error: string }>;
  register: (username: string, password: string) => Promise<{ success: true } | { success: false; error: string }>;
  logout: () => void;
  isLoggedIn: boolean;
  checking: boolean;
  sessionError: string;
  retrySession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(() => !!getSessionToken());
  const [sessionError, setSessionError] = useState('');
  const requestVersion = useRef(0);

  const retrySession = useCallback(() => {
    const version = ++requestVersion.current;
    const token = getSessionToken();
    if (!token) { setChecking(false); return; }
    void cloudSession().then(result => {
      if (version !== requestVersion.current || token !== getSessionToken()) return;
      setChecking(false);
      if (result.kind === 'valid') { setUser(result.username); setSessionError(''); }
      else if (result.kind === 'expired') {
        clearSession(); setUser(null); audioManager.stop();
        setSessionError('会话已失效，请重新登录。');
      } else setSessionError('暂时无法验证会话，请重试或重新登录。');
    });
  }, []);
  useEffect(() => {
    retrySession();
    return () => { requestVersion.current++; };
  }, [retrySession]);
  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(retrySession, 60000);
    return () => window.clearInterval(timer);
  }, [user, retrySession]);

  const login = useCallback(async (username: string, password: string) => {
    requestVersion.current++;
    const trimmed = username.trim();
    const result = await cloudLogin(trimmed, password);
    if (result.success) {
      setUser(getCurrentUser()); setChecking(false); setSessionError('');
      return { success: true as const };
    }
    return { success: false as const, error: result.error || '登录失败' };
  }, []);

  const register = useCallback(async (username: string, password: string) => {
    requestVersion.current++;
    const trimmed = username.trim();
    const result = await cloudRegister(trimmed, password);
    if (result.success) {
      const loginResult = await cloudLogin(trimmed, password);
      if (loginResult.success) { setUser(getCurrentUser()); setChecking(false); setSessionError(''); return { success: true as const }; }
      return { success: false as const, error: '注册成功，请登录后继续。' };
    }
    return { success: false as const, error: result.error || '注册失败' };
  }, []);

  const logout = useCallback(() => {
    requestVersion.current++;
    audioManager.stop();
    cloudLogout();
    setSessionError('');
    setUser(null);
  }, []);

  const value: AuthContextValue = {
    user,
    login,
    register,
    logout,
    isLoggedIn: user !== null, checking, sessionError, retrySession,
  };

  return React.createElement(AuthContext.Provider, { value }, children);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth 必须在 AuthProvider 内部使用');
  }
  return ctx;
}
