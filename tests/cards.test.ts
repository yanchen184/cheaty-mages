import { describe, expect, it } from 'vitest';
import { FIGHTERS, JUDGES, SPELLS, getFighter, getJudge, getSpell, isBanned, spellDeckIds } from '../src/shared/cards';
import { effectiveManaLimit, fighterMana, fighterPower, findBoardSpell } from '../src/shared/engine';
import type { GameState, Target } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { act, betAll, newGame, setHand, setJudge } from './helpers';

describe('card set', () => {
  it('has 72 spells, 10 fighters and 8 judges', () => {
    expect(spellDeckIds()).toHaveLength(72);
    expect(FIGHTERS).toHaveLength(10);
    expect(JUDGES).toHaveLength(8);
  });
  it('uses unique ids and unique fighter base power', () => {
    expect(new Set(SPELLS.map((s) => s.id)).size).toBe(SPELLS.length);
    expect(new Set(FIGHTERS.map((f) => f.power)).size).toBe(FIGHTERS.length);
  });
});

describe('每張咒語的效果與牌面、規則書一致', () => {
  const FAN = 'fan'; // 上限 14、無禁令，避免裁判干擾單卡效果
  const target = (def: (typeof SPELLS)[number], s: GameState): Target => {
    switch (def.target) {
      case 'fighter':
        return { kind: 'fighter', index: 0 };
      case 'player':
        return { kind: 'player', seat: 1 };
      case 'judge':
        return { kind: 'judge' };
      case 'boardSpell':
        return { kind: 'boardSpell', uid: s.fighters[0].spells[0].uid };
      default:
        return { kind: 'none' };
    }
  };
  /** 在第一場施法階段讓座位 0 對預設目標施放該咒語；fighter0 指定 0 號鬥士。 */
  const castOne = (spellId: string, fighter0 = 'wyrm') => {
    let s = newGame(2, { fighters: [fighter0, ...FIGHTERS.map((f) => f.id).filter((id) => id !== fighter0)] });
    s = setJudge(s, FAN);
    s = betAll(s, {});
    s = setHand(s, 0, [spellId, 'cheer']);
    s = setHand(s, 1, ['cheer']);
    if (getSpell(spellId).target === 'boardSpell') {
      s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 0 } });
      s = act(s, 1, { type: 'pass' });
    }
    const before = s;
    const after = act(s, 0, { type: 'cast', cardUid: 's0-0', target: target(getSpell(spellId), s) });
    return { before, after };
  };

  it.each(SPELLS.map((d) => [d.id, d] as const))('%s', (id, def) => {
    if (def.forbidden) expect(def.text.startsWith('禁咒')).toBe(true);
    if (def.effect.kind === 'power') {
      const a = def.effect.amount;
      expect(def.text).toContain(`戰力 ${a > 0 ? '+' : ''}${a}`);
    }
    const { before, after } = castOne(id);
    const onFighter = after.fighters[0].spells.find((p) => p.uid === 's0-0');
    const inDiscard = after.discard.some((c) => c.uid === 's0-0');
    // p10：賦予覆蓋放在鬥士旁、直接正面放在鬥士旁、支援立即結算後棄掉，持續支援正面留在目標上
    if (def.type === 'enchant') expect(onFighter?.faceDown).toBe(true);
    if (def.type === 'direct') expect(onFighter?.faceDown).toBe(false);
    if (def.type === 'support' && !def.enduring) {
      expect(inDiscard).toBe(true);
      expect(findBoardSpell(after, 's0-0')).toBeNull();
    }
    if (def.enduring) {
      expect(inDiscard).toBe(false);
      expect(findBoardSpell(after, 's0-0')?.spell.faceDown).toBe(false);
    }
    if (def.type === 'enchant') {
      const other = viewFor(after, 1).fighters[0].spells.find((p) => p.ownerSeat === 0 && p.faceDown);
      expect(other && Object.keys(other).sort()).toEqual(['faceDown', 'ownerSeat']);
    }
    if (def.target === 'fighter') {
      const spells = after.fighters[0].spells;
      const prev = before.fighters[0].spells;
      expect(fighterMana(spells) - fighterMana(prev)).toBe(def.mana);
      const gained = fighterPower('wyrm', spells) - fighterPower('wyrm', prev);
      // p18：魔力增幅／封印只改魔力，不改戰力
      expect(gained).toBe(def.effect.kind === 'power' ? def.effect.amount : 0);
    }
    if (def.effect.kind === 'dispelSpell') expect(after.fighters[0].spells).toHaveLength(0);
    if (def.effect.kind === 'draw') expect(after.seats[0]!.hand).toHaveLength(1 + def.effect.amount);
    if (def.effect.kind === 'judgeLimit') expect(effectiveManaLimit(after)).toBe(getJudge(FAN).manaLimit + def.effect.amount);
    if (def.effect.kind === 'playerPrize') expect(after.seats[1]!.zone.map((z) => z.uid)).toEqual(['s0-0']);
    if (def.effect.kind === 'swapJudge') expect(after.judge!.defId).not.toBe(FAN);
  });

  it('亡靈只反轉戰力加減，賞金類效果不變（p17）', () => {
    for (const def of SPELLS.filter((d) => d.target === 'fighter')) {
      const { after } = castOne(def.id, 'lich');
      const spells = after.fighters[0].spells;
      const expected = def.effect.kind === 'power' ? getFighter('lich').power - def.effect.amount : getFighter('lich').power;
      expect(fighterPower('lich', spells), def.id).toBe(expected);
    }
  });

  it('換班令是支援咒語，禁止支援咒語的裁判也禁止它（p18 Dimension Door）', () => {
    expect(isBanned(getSpell('gate'), getJudge('nun'))).toBe(true);
    expect(JUDGES.filter((j) => j.bans.includes('support')).length).toBeGreaterThan(0);
  });
});
