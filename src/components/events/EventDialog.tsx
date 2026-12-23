// ============================================================
// 突发事件对话框 —— 《晋·信》
// ============================================================

import { useGameState } from '../../hooks/useGameState';
import { EffectSummary } from '../common/EffectSummary';
import { canAffordEffects } from '../../engine/commands';
import type { GameEvent } from '../../types';

// 事件类型图标
const EVENT_TYPE_ICONS: Record<string, string> = {
  story: '📜',
  crisis: '⚠️',
  random: '⚡',
};

interface EventDialogProps {
  event: GameEvent;
}

export function EventDialog({ event }: EventDialogProps) {
  const { state, execute } = useGameState();
  const icon = EVENT_TYPE_ICONS[event.type] || '📋';
  const handleChoice = (option: (typeof event.options)[number]) => execute({ type: 'resolveEvent', eventId: event.id, optionId: option.id });
  const canAfford = (option: (typeof event.options)[number]) => {
    return canAffordEffects(state, option.effects);
  };

  // 事件描述换行处理
  const description = event.description || '';

  return (
    <div className="phase-enter">
      {/* 危机事件：警戒边框装饰 */}
      {event.type === 'crisis' && (
        <img
          src={import.meta.env.BASE_URL + 'img/border-thunder-hy.webp'}
          alt=""
          className="event-border-strip"
          loading="lazy"
        />
      )}

      {/* 事件标题横幅 */}
      <div
        style={{
          background: event.type === 'crisis'
            ? 'linear-gradient(135deg, rgba(178, 34, 34, 0.08), rgba(192, 57, 43, 0.12))'
            : 'linear-gradient(135deg, rgba(139, 37, 0, 0.04), rgba(184, 134, 11, 0.06))',
          border: `2px solid ${event.type === 'crisis' ? 'rgba(178, 34, 34, 0.3)' : 'var(--color-paper-border)'}`,
          borderLeft: `5px solid ${event.type === 'crisis' ? 'var(--color-loss)' : 'var(--color-red-seal)'}`,
          borderRadius: 8,
          padding: '24px 28px',
          marginBottom: 28,
        }}
      >
        <div style={{ fontSize: '1.3rem', fontWeight: 700, marginBottom: 12 }}>
          <span style={{ marginRight: 8 }}>{icon}</span>
          {event.title}
          {event.type === 'crisis' && (
            <span className="urgent-badge" style={{ marginLeft: 12 }}>紧急</span>
          )}
        </div>
        <div
          className="card__body"
          style={{ marginBottom: 0, whiteSpace: 'pre-line', lineHeight: 1.9 }}
        >
          {description}
        </div>
      </div>

      {/* 选项 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {event.options.every(opt => !canAfford(opt)) && (
          <button className="btn btn--lg" onClick={() => execute({ type: 'resolveEvent', eventId: event.id, optionId: '__unaffordable' })}>无力应对（信誉 −8）</button>
        )}
        {event.options.map((opt) => (
          <button
            key={opt.id}
            className="btn btn--lg"
            onClick={() => handleChoice(opt)}
            disabled={!canAfford(opt)}
            style={{
              textAlign: 'left',
              justifyContent: 'flex-start',
              padding: '14px 20px',
              borderColor: 'var(--color-paper-border)',
              backgroundColor: 'rgba(250, 248, 242, 0.7)',
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{opt.text}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)' }}>
                {canAfford(opt) ? <EffectSummary effects={opt.effects} /> : '库银不足'}
              </div>
            </div>
            <span style={{ marginLeft: 12, color: 'var(--color-ink-muted)', fontSize: '1.1rem' }}>
              →
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
