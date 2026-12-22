import type { EventEffects } from '../../types';

const names = { headquarters: '总号', hankou: '汉口', zhangjiakou: '张家口', inTransit: '在途' };
const relations = { government: '官府', merchantGuild: '商帮', owner: '东家' };

export function signed(value: number): string {
  return (value > 0 ? '+' : '') + value.toLocaleString();
}

export function EffectSummary({ effects }: { effects: EventEffects }) {
  const amounts = Object.entries(effects.silver ?? {}).filter(([, amount]) => amount !== 0)
    .map(([key, amount]) => names[key as keyof typeof names] + ' ' + signed(amount) + ' 两');
  const connections = Object.entries(effects.connections ?? {}).filter(([, value]) => value !== 0)
    .map(([key, value]) => relations[key as keyof typeof relations] + ' ' + signed(value));
  const items = [...amounts, ...connections];
  if (effects.reputation) items.push('信誉 ' + signed(effects.reputation));
  if (effects.staffLoyalty) items.push('伙友忠诚 ' + signed(effects.staffLoyalty));
  if (effects.externalDeposits) items.push('外部存款 ' + signed(effects.externalDeposits) + ' 两');
  if (effects.cipherChange) items.push('重置密押安全期');
  return items.length ? <span className="effect-summary">{items.join(' · ')}</span> : null;
}
