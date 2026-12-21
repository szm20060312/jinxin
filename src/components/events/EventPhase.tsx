import { useGameState } from '../../hooks/useGameState';
import { EventDialog } from './EventDialog';

export function EventPhase() {
  const { state } = useGameState();
  const event = state.eventQueue[0];
  if (!event) return <p>事件记录缺失，请尝试恢复存档。</p>;
  return (
    <div className="phase-enter">
      <div className="section-title"><h2>{state.eventReturn === 'quarterly' ? '季度突发事件' : '重大事件'}</h2></div>
      <EventDialog event={event} />
    </div>
  );
}
