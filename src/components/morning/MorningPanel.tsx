// ============================================================
// 晨间简报面板 v2 —— 《晋·信》
//
// v2 改进（Phase A 游戏性）：
// - 单页季度摘要，关键信息一览
// - 详细简报可展开，无需逐条"知晓"
// - 一键进入季度决策
// ============================================================

import { useState } from 'react';
import { useGameState } from '../../hooks/useGameState';
import { MorningBriefCard } from './MorningBriefCard';
import { officialDue } from '../../engine/ledger';
import { CIPHER_SAFE_MONTHS, SEASON_NAMES } from '../../data/constants';

export function MorningPanel() {
  const { state, execute } = useGameState();
  const briefs = state.morningBriefs;
  const [showDetails, setShowDetails] = useState(false);
  const handleProceed = () => execute({ type: 'beginQuarter' });

  const silver = state.resources.silver;
  const rep = state.resources.reputation;
  const seasonName = SEASON_NAMES[state.date.season - 1];
  const reserveRatio = ((silver.totalSilver - silver.inTransit) / (silver.totalSilver || 1) * 100).toFixed(1);

  const previous = state.quarterlyRecords[state.quarterlyRecords.length - 1];
  const contract = state.officialRemittance;
  const due = officialDue(state);
  const pending = state.transferOrders.filter(order => order.status === 'pending' && order.target === 'hankou').reduce((sum, order) => sum + order.amount, 0);
  const shortage = Math.max(0, due - silver.hankou);
  const upcoming = contract?.installments.filter(i => i.remaining > 0).reduce((sum, i) => sum + i.remaining, 0) ?? 0;
  const safeMonths = CIPHER_SAFE_MONTHS[state.cipher.current];

  return (
    <div className="phase-enter">
      <img
        src="/img/banner-morning-hy.png"
        alt="晨间简报"
        className="panel-banner"
        loading="lazy"
      />

      <div style={{ marginBottom: 24 }}>
        <h2>📋 {state.date.year}年 · {seasonName}季</h2>
        <p className="text-muted" style={{ marginTop: 4 }}>
          大掌柜，请过目本季摘要。
        </p>
      </div>

      {previous && <div className="card">
        <strong>上季经营</strong>
        <p>净利 {previous.netIncome.toLocaleString()} 两 · 汇兑 {(previous.hankouVolume + previous.zhangjiakouVolume).toLocaleString()} 两</p>
        <p>汇费 {(previous.hankouRevenue + previous.zhangjiakouRevenue).toLocaleString()} 两 · 放款利息 {previous.loanInterest.toLocaleString()} 两 · 运营及存息 {(-previous.operatingExpense - previous.depositExpense).toLocaleString()} 两</p>
      </div>}
      {contract && <div className="card" role="status">
        <strong>官银汇兑 · 汉口分号</strong>
        <p>受托本金 {contract.principal.toLocaleString()} 两 · 已兑付 {contract.paid.toLocaleString()} 两 · 未兑付 {upcoming.toLocaleString()} 两</p>
        <p>本季到期 {due.toLocaleString()} 两 · 汉口现银 {silver.hankou.toLocaleString()} 两 · 在途待送达 {pending.toLocaleString()} 两</p>
        {shortage > 0 && <p className="text-loss">尚缺 {shortage.toLocaleString()} 两，请筹资或调度。</p>}
        <p>待收垫款 {contract.receivables.reduce((sum, r) => sum + r.amount, 0).toLocaleString()} 两 · 已赚汇费 {contract.fees.toLocaleString()} 两</p>
      </div>}
      {state.emergencyLoan > 0 && <div className="card"><strong>地下钱庄借款 {state.emergencyLoan.toLocaleString()} 两</strong><p>未偿清时每季利息 3,000 两。</p><button className="btn" disabled={silver.headquarters <= 0} onClick={() => execute({ type: 'repayLoan' })}>偿还借款</button></div>}
      {/* HQ 枯竭紧急警告 */}
      {silver.headquarters <= 0 && (
        <div style={{
          background: 'rgba(178,34,34,0.08)',
          border: '2px solid var(--color-loss)',
          borderRadius: 8,
          padding: '16px 20px',
          marginBottom: 20,
          textAlign: 'center',
        }}>
          <div style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--color-loss)', marginBottom: 4 }}>
            🚨 总号库银耗尽
          </div>
          <div style={{ color: 'var(--color-ink-muted)', fontSize: '0.85rem' }}>
            无法执行巡查、调拨等操作。请立即从分号调回银两，或通过「银两运营」决策回补总号。
          </div>
        </div>
      )}

      {/* 季度摘要面板 */}
      <div style={{
        background: 'var(--color-paper)',
        border: '1px solid var(--color-paper-border)',
        borderRadius: 8,
        padding: '20px 24px',
        marginBottom: 20,
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '12px 24px',
      }}>
        <div>
          <span style={{ color: 'var(--color-ink-muted)', fontSize: '0.78rem' }}>💰 库银</span>
          <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{(silver.totalSilver / 10_000).toFixed(1)} 万两</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-light)' }}>
            总号 {Math.round(silver.headquarters / 10_000)}万 · 在途 {Math.round(silver.inTransit / 10_000)}万
          </div>
        </div>
        <div>
          <span style={{ color: 'var(--color-ink-muted)', fontSize: '0.78rem' }}>📊 现银占比</span>
          <div style={{ fontSize: '1.1rem', fontWeight: 700, color: Number(reserveRatio) < 20 ? 'var(--color-loss)' : 'var(--color-ink)' }}>
            {reserveRatio}%
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-light)' }}>
            {Number(reserveRatio) >= 25 ? '✅ 安全' : Number(reserveRatio) >= 15 ? '⚡ 偏低' : '🚨 危险'}
          </div>
        </div>
        <div>
          <span style={{ color: 'var(--color-ink-muted)', fontSize: '0.78rem' }}>⭐ 信誉</span>
          <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{rep}</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-light)' }}>
            {rep >= 85 ? '金字招牌' : rep >= 70 ? '信誉卓著' : rep >= 40 ? '中规中矩' : rep >= 20 ? '风雨飘摇' : '信用破产'}
          </div>
        </div>
        <div>
          <span style={{ color: 'var(--color-ink-muted)', fontSize: '0.78rem' }}>🔐 密押</span>
          <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{state.cipher.monthsUsed} 月</div>
          <div style={{ fontSize: '0.72rem', color: state.cipher.monthsUsed >= safeMonths ? 'var(--color-loss)' : 'var(--color-ink-light)' }}>
            {state.cipher.monthsUsed >= safeMonths ? '⚠️ 建议更换' : '安全期内'}
          </div>
        </div>
      </div>

      {/* 详细简报（可展开） */}
      {briefs.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <button
            className="btn"
            onClick={() => setShowDetails(!showDetails)}
            style={{ fontSize: '0.85rem' }}
          >
            {showDetails ? '收起详细简报 ▲' : `查看详细简报（${briefs.length} 条） ▸`}
          </button>
          {showDetails && (
            <div style={{ marginTop: 12 }}>
              {briefs.map(brief => (
                <MorningBriefCard key={brief.id} brief={brief} onAcknowledge={() => {}} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* 一键进入决策 */}
      <div style={{ textAlign: 'center', marginTop: 24 }}>
        <button className="btn btn--primary" onClick={handleProceed}>
          进入季度决策 →
        </button>
      </div>
    </div>
  );
}
