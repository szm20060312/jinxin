// ============================================================
// 日志面板 —— 《晋·信》
//
// 展示最近 50 条经营日志，按时间倒序
// ============================================================

import { useState } from 'react';
import { useGameState } from '../../hooks/useGameState';
import { useNav } from '../layout/AppShell';

type FilterType = 'all' | 'decision' | 'event' | 'finance';

const FILTER_KEYWORDS: Record<FilterType, string[]> = {
  all: [],
  decision: ['决策', '颁布', '号规', '确认', '采纳'],
  event: ['【', '事件', '突发'],
  finance: ['汇兑', '分红', '利润', '利息'],  // BUG-025: 移除过于宽泛的 '两' 和 '银'
};

export function LogPanel() {
  const { state } = useGameState();
  const { setView } = useNav();
  const [filter, setFilter] = useState<FilterType>('all');
  const [year, setYear] = useState<number | null>(null);
  const entries = state.financialEntries.filter(entry => year === null || entry.year === year).slice().reverse();
  const years = [...new Set(state.financialEntries.map(entry => entry.year))].sort((a,b)=>b-a);

  const filtered = (() => {
    if (filter === 'all') return state.logs;
    const keywords = FILTER_KEYWORDS[filter];
    return state.logs.filter(log =>
      keywords.some(kw => log.includes(kw))
    );
  })();

  return (
    <div className="phase-enter">
      <button className="back-btn" onClick={() => setView('game')}>
        ← 返回票号
      </button>
      <div className="section-title">
        <h2>📜 经营日志</h2>
        <span style={{ fontSize: '0.85rem', color: 'var(--color-ink-muted)', marginLeft: 'auto' }}>
          共 {state.logs.length} 条
        </span>
      </div>

      {/* 筛选 */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, marginTop: -12 }}>
        {(['all', 'decision', 'event', 'finance'] as FilterType[]).map(f => {
          const labels: Record<FilterType, string> = {
            all: '全部',
            decision: '决策',
            event: '事件',
            finance: '银钱',
          };
          return (
            <button
              key={f}
              className={`btn btn--sm ${filter === f ? 'btn--primary' : ''}`}
              onClick={() => setFilter(f)}
            >
              {labels[f]}
            </button>
          );
        })}
      </div>

      {filter === 'finance' && <section className="card">
        <h3>经营流水</h3>
        <label>年份 <select value={year ?? ''} onChange={e => setYear(e.target.value ? Number(e.target.value) : null)}>
          <option value="">全部</option>{years.map(y => <option key={y} value={y}>{y} 年</option>)}
        </select></label>
        {state.historyStartQuarter > 0 && <p className="text-muted">历史存档从第 {state.historyStartQuarter + 1} 季起记录流水。</p>}
        {entries.map((entry, i) => <div className="log-entry" key={i}>
          <span>{entry.year}年{['','春','夏','秋','冬'][entry.season]}季 · {entry.description}</span>
          <span className={entry.cashChange < 0 ? 'text-loss' : 'text-profit'}>{entry.cashChange >= 0 ? '+' : ''}{entry.cashChange.toLocaleString()} 两</span>
        </div>)}
        {!entries.length && <p>暂无本期流水。</p>}
        <p>现金净变动 {entries.reduce((sum, entry) => sum + entry.cashChange, 0).toLocaleString()} 两 · 利润 {entries.reduce((sum, entry) => sum + entry.profit, 0).toLocaleString()} 两</p>
      </section>}
      {/* 日志列表 */}
      {filter !== 'finance' && (filtered.length === 0 ? (
        <div className="empty-state">
          <img
            src={import.meta.env.BASE_URL + 'img/empty-log-hy.webp'}
            alt="暂无日志"
            className="empty-state__image"
            loading="lazy"
          />
          <h3>暂无日志</h3>
          <p className="text-muted">开始经营后将在此记录每一步决策。</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
          {filtered.map((log, i) => (
            <div
              key={`log-${filtered.length - i}-${log.substring(0, 16)}`}
              className="log-entry"
              style={{
                borderLeft: log.includes('【') ? '3px solid var(--color-red-seal)' :
                  log.includes('两') ? '3px solid var(--color-gold)' :
                  '3px solid transparent',
              }}
            >
              <span className="log-entry__index" style={{ color: 'var(--color-ink-muted)' }}>
                {filtered.length - i}
              </span>
              <span>{log}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
