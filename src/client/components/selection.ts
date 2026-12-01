import { getSpell } from '../../shared/cards';
import type { Target } from '../../shared/types';

export type Mode =
  | { kind: 'idle' }
  | { kind: 'cast'; uid: string; defId: string; target: Target | null; payFoul: boolean }
  | { kind: 'peek'; uid: string; fighter: number | null };

export const IDLE: Mode = { kind: 'idle' };

/** 由畫面上的區域（data-zone）與正面咒語 uid 推出某張咒語的施放目標；不合法時回傳 null。 */
export function targetFor(defId: string, zone: string | null, spellUid: string | null): Target | null {
  const def = getSpell(defId);
  switch (def.target) {
    case 'none':
      return { kind: 'none' };
    case 'boardSpell':
      return spellUid ? { kind: 'boardSpell', uid: spellUid } : null;
    case 'judge':
      return zone === 'judge' ? { kind: 'judge' } : null;
    case 'fighter': {
      const m = zone?.match(/^fighter-(\d)$/);
      return m ? { kind: 'fighter', index: Number(m[1]) } : null;
    }
    case 'player': {
      const m = zone?.match(/^player-(\d)$/);
      return m ? { kind: 'player', seat: Number(m[1]) } : null;
    }
  }
}

export function zoneOf(target: Target | null): string | null {
  if (!target) return null;
  switch (target.kind) {
    case 'fighter':
      return `fighter-${target.index}`;
    case 'player':
      return `player-${target.seat}`;
    case 'judge':
      return 'judge';
    default:
      return null;
  }
}

/** 從指標下的元素找出最近的區域與正面咒語。 */
export function hitTest(x: number, y: number): { zone: string | null; spellUid: string | null } {
  const el = document.elementFromPoint(x, y);
  const zone = el?.closest<HTMLElement>('[data-zone]')?.dataset.zone ?? null;
  const spellUid = el?.closest<HTMLElement>('[data-spell-uid]')?.dataset.spellUid ?? null;
  return { zone, spellUid };
}

export const TARGET_HINT: Record<string, string> = {
  fighter: '選一位鬥士',
  player: '選一位玩家（座位區）',
  judge: '目標是裁判',
  boardSpell: '選一張場上正面的咒語',
  none: '不需要目標',
};
