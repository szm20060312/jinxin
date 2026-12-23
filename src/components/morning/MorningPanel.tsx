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
import { ownedSilver } from '../../engine/gameState';
import { officialCoverage, officialDue } from '../../engine/ledger';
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
  const shortage = Math.max(0, due - officialCoverage(state));
  const upcoming = contract?.installments.filter(i => i.remaining > 0).reduce((sum, i) => sum + i.remaining, 0) ?? 0;
  const safeMonths = CIPHER_SAFE_MONTHS[state.cipher.current];
  const seasonInfo = [
    '春季 · 农贷需求旺盛，放款利息收益 +10%。',
    '夏季 · 汛期商路受扰，汇兑量基础 −10%，突发事件概率提高。',
    '秋季 · 茶粮交易旺季，汇兑量基础 +25%，留意冬季兑付。',
    '冬季 · 年关汇兑量基础 +10%，注意暴雪、兑付与分红。',
  ][state.date.season - 1];
  const relationUsed = state.quarterActions.includes('relationship');

  return (
    <div className="phase-enter">
      <img
        src={import.meta.env.BASE_URL + 'img/banner-morning-hy.webp'}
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

      <div className="season-note">{seasonInfo}</div>
      {previous && <div className="card">
        <strong>上季经营</strong>
        <p>净利 {previous.netIncome.toLocaleString()} 两 · 现金净变动 {(previous.ending - previous.beginning).toLocaleString()} 两 · 汇兑 {(previous.hankouVolume + previous.zhangjiakouVolume).toLocaleString()} 两</p>
        <p>汇费 {(previous.hankouRevenue + previous.zhangjiakouRevenue).toLocaleString()} 两 · 放款利息 {previous.loanInterest.toLocaleString()} 两 · 运营及存息 {(-previous.operatingExpense - previous.depositExpense).toLocaleString()} 两</p>
      </div>}
      {contract && <div className="card" role="status">
        <strong>官银汇兑 · 汉口分号</strong>
        <p>受托本金 {contract.principal.toLocaleString()} 两 · 已兑付 {contract.paid.toLocaleString()} 两 · 未兑付 {upcoming.toLocaleString()} 两</p>
        <p>本季到期 {due.toLocaleString()} 两 · 汉口现银 {silver.hankou.toLocaleString()} 两 · 在途待送达 {pending.toLocaleString()} 两</p>
        {upcoming > due && <p>下季及以后到期 { (upcoming - due).toLocaleString() } 两，建议提前选择专项调拨。</p>}
        {shortage > 0 && <p className="text-loss">尚缺 {shortage.toLocaleString()} 两，请筹资或调度。</p>}
        <p>到期前确定可用 {officialCoverage(state).toLocaleString()} 两</p>
        <p>待收垫款 {contract.receivables.reduce((sum, r) => sum + r.amount, 0).toLocaleString()} 两 · 已赚汇费 {contract.fees.toLocaleString()} 两</p>
      </div>}
      {state.emergencyLoan > 0 && <div className="card"><strong>地下钱庄借款 {state.emergencyLoan.toLocaleString()} 两</strong><p>未偿清时每季利息 3,000 两。</p><button className="btn" disabled={silver.headquarters <= 0} onClick={() => execute({ type: 'repayLoan' })}>偿还借款</button></div>}
      <section className="card">
        <h3>经营人脉</h3>
        <p className="text-muted">每季可择一项，明确消耗与后果。</p>
        <div className="action-grid">
          <button className="btn" disabled={relationUsed || state.resources.connections.government < 15} onClick={() => execute({ type: 'relationship', action: 'government' })}>官府引荐 · 官府 −15，汇兑量 +15%</button>
          <button className="btn" disabled={relationUsed || state.guildDebt > 0 || state.resources.connections.merchantGuild < 20} onClick={() => execute({ type: 'relationship', action: 'merchantGuild' })}>商帮担保 · 商帮 −20，汉口借五万两，两个季度后还</button>
          <button className="btn" disabled={relationUsed || state.ownerBailoutUsed || state.resources.connections.owner < 20} onClick={() => execute({ type: 'relationship', action: 'owner' })}>东家援资 · 信任 −20，总号增三万两（本局一次）</button>
        </div>
        {relationUsed && <p role="status">本季人脉行动已完成。</p>}
        {state.marketBoost > 0 && <p>本季额外汇兑量 +{Math.round(state.marketBoost * 100)}%</p>}
        {state.guildDebt > 0 && <p>商帮担保待还 {state.guildDebt.toLocaleString()} 两 · {Math.max(0, state.guildDebtDue - state.completedQuarters)} 季后到期</p>}
      </section>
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
      <div className="responsive-grid" style={{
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
            净自有银 {(ownedSilver(state) / 10000).toFixed(1)}万 · 总号 {Math.round(silver.headquarters / 10_000)}万 · 在途 {Math.round(silver.inTransit / 10_000)}万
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

      {briefs.filter(brief => brief.category === 'crisis').map(brief => <MorningBriefCard key={brief.id} brief={brief} />)}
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
              {briefs.filter(brief => brief.category !== 'crisis').map(brief => (
                <MorningBriefCard key={brief.id} brief={brief} />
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
