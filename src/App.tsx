// ============================================================
// 应用入口 —— 《晋·信》
// ============================================================

import { useState, createContext, useContext, useCallback } from 'react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { GameProvider } from './hooks/useGameState';
import { ToastProvider } from './components/common/Toast';
import { ConfirmProvider } from './components/common/Confirm';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { GameRouter } from './components/GameRouter';
import { LoginPage } from './components/auth/LoginPage';
import { DifficultySelect } from './components/auth/DifficultySelect';
import { EndingPreview } from './components/auth/EndingPreview';
import { StoryIntro } from './components/auth/StoryIntro';
import { archiveSave, exportSave, importSave, readSave, recoverLegacy } from './utils/gameStorage';
import { createInitialState } from './engine/gameState';
import { audioManager } from './utils/audioManager';
import type { Difficulty } from './types';

// 重新开局上下文——深层次组件（Header/GameOverPanel）通知顶层重置难度
const RestartContext = createContext<() => void>(() => {});

export function useRestartGame() {
  return useContext(RestartContext);
}

function PlayerGame({ user }: { user: string }) {
  const [loaded, setLoaded] = useState(() => readSave(user));
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showIntro, setShowIntro] = useState(true);
  const [gameKey, setGameKey] = useState(0);
  const [error, setError] = useState('');
  const handleImport = async (file?: File) => {
    if (!file) return;
    if (!window.confirm('导入存档会备份当前进度并切换至所选存档，是否继续？')) return;
    try {
      importSave(user, await file.text());
      setLoaded(readSave(user));
      setGameKey(k => k + 1);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : '导入失败'); }
  };

  const handleResetToMenu = useCallback(() => {
    try {
      archiveSave(user);
      audioManager.stop();
      setLoaded({ kind: 'missing', raw: null });
      setDifficulty(null);
      setShowPreview(false);
      setShowIntro(true);
      setGameKey(k => k + 1);
      setError('');
    } catch {
      setError('无法备份旧存档，请释放浏览器存储后重试。');
    }
  }, [user]);

  if (loaded.kind === 'blocked') {
    return <div className="empty-state" style={{ padding: 24 }}>
      <h2>存档需要恢复</h2><p>{loaded.reason}</p>{error && <p role="alert">{error}</p>}
      {loaded.raw && <button className="btn" onClick={() => exportSave(loaded.raw!)}>导出原存档</button>}
      {loaded.raw && <button className="btn" onClick={() => {
        try { recoverLegacy(user, loaded.raw!); setLoaded(readSave(user)); }
        catch (e) { setError(e instanceof Error ? e.message : '恢复失败'); }
      }}>保留当前余额继续</button>}
      <button className="btn" onClick={handleResetToMenu}>备份原件并新开局</button>
      <label>导入备份 <input type="file" accept="application/json,.json" onChange={e => void handleImport(e.target.files?.[0])} /></label>
    </div>;
  }

  if (loaded.kind === 'missing' && showIntro) return <>
    <div className="save-import"><label>导入已有存档 <input type="file" accept="application/json,.json" onChange={e => void handleImport(e.target.files?.[0])} /></label>{error && <p role="alert">{error}</p>}</div>
    <StoryIntro onFinish={() => setShowIntro(false)} />
  </>;
  if (loaded.kind === 'missing' && !difficulty) return <DifficultySelect onSelect={(d) => { setDifficulty(d); setShowPreview(true); }} />;
  if (loaded.kind === 'missing' && showPreview && difficulty) return <EndingPreview difficulty={difficulty} onStart={() => setShowPreview(false)} />;

  return (
    <RestartContext.Provider value={handleResetToMenu}>
      {error && <p role="alert">{error}</p>}
      <GameProvider key={gameKey} username={user} initial={loaded.kind === 'ready' ? loaded.state : createInitialState(difficulty ?? 'normal')} raw={loaded.raw}>
        <AppShell><GameRouter /></AppShell>
      </GameProvider>
    </RestartContext.Provider>
  );
}

function GameApp() {
  const { user, checking, sessionError, retrySession } = useAuth();
  if (checking) return <div className="empty-state" role="status">正在验证大掌柜身份……</div>;
  return user ? <PlayerGame key={user} user={user} /> : <>
    {sessionError && <div role="alert" className="session-message">{sessionError} <button className="btn btn--sm" onClick={retrySession}>重试验证</button></div>}
    <LoginPage />
  </>;
}

function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <ConfirmProvider>
            <GameApp />
          </ConfirmProvider>
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
