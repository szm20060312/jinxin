// ============================================================
// 季度决策面板 v2 —— 《晋·信》
//
// v2 改进：
// - 进入时概率触发突发事件（优先处理）
// - 决策卡片动态组合（4 核心 + 1~2 动态）
// - 精美选项按钮样式 + 动画过渡
// ============================================================

import { useGameState } from '../../hooks/useGameState';
import { previewQuarter } from '../../engine/commands';
import type { QuarterlyDecision, DecisionOption } from '../../types';

// ---- 分类元数据 ----
const CATEGORY_META: Record<string, { icon: string; label: string; cssClass: string }> = {
  fund: { icon: '💰', label: '银两', cssClass: 'decision-card--fund' },
  pricing: { icon: '📊', label: '费率', cssClass: 'decision-card--pricing' },
  staff: { icon: '👤', label: '人事', cssClass: 'decision-card--staff' },
  inspection: { icon: '🔍', label: '巡查', cssClass: 'decision-card--inspection' },
};

// ================================================================
// 决策卡片
// ================================================================

interface DecisionCardProps {
  decision: QuarterlyDecision;
  selectedIds: string[];
  onSelect: (decision: QuarterlyDecision, option: DecisionOption) => void;
  index: number;
}

function DecisionCard({ decision, selectedIds, onSelect, index }: DecisionCardProps) {
  const meta = CATEGORY_META[decision.category] || { icon: '📋', label: '其他', cssClass: '' };
  const isMulti = decision.multiSelect === true;

  const isUrgent = decision.title.includes('⚠️') || decision.title.includes('⚡');

  return (
    <div
      className={`card ${meta.cssClass}${isUrgent ? ' decision-card--urgent' : ''}`}
      style={{ animationDelay: `${index * 60}ms`, animationFillMode: 'both' }}
    >
      <div className="card__title">
        <span style={{ fontSize: '1.1rem' }}>{meta.icon}</span>
        <span style={{ fontSize: '0.72rem', color: 'var(--color-ink-muted)', fontWeight: 400 }}>
          [{meta.label}]
        </span>
        <span style={{ fontWeight: 700 }}>{decision.title}</span>

        {isUrgent && <span className="urgent-badge">紧急</span>}

        {decision.currentValue !== undefined && (
          <span style={{
            fontSize: '0.78rem',
            color: 'var(--color-ink-light)',
            fontWeight: 400,
            marginLeft: 'auto',
          }}>
            当前：{decision.currentValue}
          </span>
        )}
      </div>

      <div className="card__body" style={{ whiteSpace: 'pre-line' }}>
        {decision.description}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {decision.options.map(opt => {
          const isSelected = selectedIds.includes(opt.id);
          const isDefault =
            opt.id === 'keep' ||
            opt.id === 'silver_none' ||
            opt.id === 'keep_pricing';

          return (
            <button
              key={opt.id}
              disabled={opt.disabled === true}
              title={opt.disabled ? (opt.disabledReason || '条件不满足') : undefined}
              className={`option-btn ${isSelected ? 'option-btn--selected' : ''} ${isDefault && !isSelected ? 'option-btn--default' : ''}`}
              onClick={() => !opt.disabled && onSelect(decision, opt)}
              style={opt.disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
            >
              {isMulti ? (
                <span className="option-radio">{isSelected ? '☑' : '☐'}</span>
              ) : (
                <span className="option-radio">{isSelected ? '●' : '○'}</span>
              )}
              <span className="option-text">
                <div>{opt.label}</div>
                {opt.predictedImpact && (
                  <div className="option-impact">{opt.predictedImpact}</div>
                )}
              </span>
              {isDefault && !isSelected && !isMulti && (
                <span className="option-badge">默认</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ================================================================
// 模拟动画
// ================================================================

export function QuarterlyPanel() {
  const { state, execute } = useGameState();
  const decisions = state.pendingDecisions;
  const selections = state.selections;
  const selectedCount = Object.values(selections).filter(ids => ids.length > 0).length;
  let previewError = '';
  let projectedSilver = state.resources.silver.totalSilver;
  try { projectedSilver = previewQuarter(state).resources.silver.totalSilver; }
  catch (error) { previewError = error instanceof Error ? error.message : '选择无法执行'; }

  const handleSelect = (decision: QuarterlyDecision, option: DecisionOption) => {
    execute({ type: 'select', decisionId: decision.id, optionId: option.id });
  };
  const handleConfirm = () => execute({ type: 'settleQuarter' });

  // 常规决策面板
  return (
    <div className="phase-enter">
      <img
        src="/img/banner-quarterly-hy.png"
        alt="季度决策"
        className="panel-banner"
        loading="lazy"
      />
      <div className="section-title">
        <h2>📊 季度决策</h2>
        <span style={{ fontSize: '0.85rem', color: 'var(--color-ink-muted)', marginLeft: 'auto' }}>
          {state.date.year}年 · {['', '春', '夏', '秋', '冬'][state.date.season]}季
        </span>
      </div>

      <p className="text-muted" style={{ marginBottom: 24, marginTop: -12 }}>
        请大掌柜阅览各项并做出决策。未做选择的将维持现状。
      </p>

      {/* 决策卡片列表 */}
      {decisions.map((decision, i) => (
        <DecisionCard
          key={decision.id}
          decision={decision}
          selectedIds={selections[decision.id] || []}
          onSelect={handleSelect}
          index={i}
        />
      ))}

      <div className="card" role="status">
        {previewError || '决策后自有总银预计 ' + projectedSilver.toLocaleString() + ' 两（季度营收结算前）'}
      </div>
      {/* 底部确认栏 */}
      <div className="sticky-footer">
        <div style={{ marginBottom: 12, fontSize: '0.85rem' }} className="text-muted">
          已做 <strong>{selectedCount}</strong> / {decisions.length} 项决策
          {selectedCount < decisions.length && ' — 未选的将维持现状'}
        </div>
        <button
          className="btn btn--primary btn--lg"
          onClick={handleConfirm}
          disabled={!!previewError}
        >
          📜 颁布号规，推进一步
        </button>
      </div>
    </div>
  );
}
