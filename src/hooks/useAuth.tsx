import React, { createContext, useCallback, useContext, useState } from 'react';
import { audioManager } from '../utils/audioManager';

interface AuthContextValue {
  user: string | null;
  login: (name: string) => { success: true } | { success: false; error: string };
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const USER_KEY = 'jinxin_current_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<string | null>(() => localStorage.getItem(USER_KEY));
  const login = useCallback((name: string): ReturnType<AuthContextValue['login']> => {
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 12 || !/^[\u4e00-\u9fa5a-zA-Z0-9_]+$/.test(trimmed)) {
      return { success: false, error: '名号需为 2–12 位中文、英文、数字或下划线。' };
    }
    try {
      localStorage.setItem(USER_KEY, trimmed);
      setUser(trimmed);
      return { success: true };
    } catch {
      return { success: false, error: '无法访问浏览器存储，请检查浏览器设置。' };
    }
  }, []);
  const logout = useCallback(() => {
    audioManager.stop();
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);
  return React.createElement(AuthContext.Provider, { value: { user, login, logout } }, children);
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内部使用');
  return context;
}
