import { describe, expect, it } from 'vitest';
import { getJudge } from '../src/shared/cards';
import { applyAction, createGame, effectiveManaLimit, joinSeat, leaveSeat, setReady, startGame } from '../src/shared/engine';
import { HAND_LIMIT, REFRESH_DRAW, START_GOLD, START_HAND } from '../src/shared/types';
import { act, betAll, newGame, ok, passAll, rng, setHand, setJudge } from './helpers';

// 頁碼為 tesera.ru `CM-Rulebook.pdf` 的 PDF 頁碼。

describe('人數規格（p7、p14；2 人為本站改編）', () => {
  it('只支援 2–4 人：第 5 人入座被拒，1 人不能開局（規則書 3–6 人，5–6 人的 6 張／5 張起手未實作）', () => {
    let s = createGame();
    for (let i = 0; i < 4; i++) s = ok(joinSeat(s, `P${i}`));
    const fifth = joinSeat(s, 'P4');
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.error).toBe('房間已滿（最多 4 人）');
    let solo = ok(joinSeat(createGame(), 'Solo'));
    solo = ok(setReady(solo, 0, true));
    const r = startGame(solo, 0, rng);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('至少需要 2 人');
  });

  it.each([2, 3, 4])('%i 人：每人起始 8 張、2 金幣，牌庫扣掉發出的張數', (n) => {
    const s = newGame(n);
    const players = s.seats.filter((p) => p !== null);
    expect(players).toHaveLength(n);
    expect(players.every((p) => p.hand.length === START_HAND && p.gold === START_GOLD)).toBe(true);
    expect([START_HAND, START_GOLD]).toEqual([8, 2]);
    expect(s.spellDeck).toHaveLength(72 - 8 * n);
  });

  it.each([2, 3, 4])('%i 人：場間補牌抽 4 張、手牌上限 8', (n) => {
    expect([REFRESH_DRAW, HAND_LIMIT]).toEqual([4, 8]);
    let s = passAll(betAll(newGame(n), {}));
    expect(s.phase).toBe('refresh');
    const hand0 = s.seats[0]!.hand.map((c) => c.uid);
    s = act(s, 0, { type: 'refresh', discardUids: hand0 });
    expect(s.seats[0]!.hand).toHaveLength(4);
    const hand1 = s.seats[1]!.hand.map((c) => c.uid);
    s = act(s, 1, { type: 'refresh', discardUids: hand1.slice(0, 1) });
    expect(s.seats[1]!.hand).toHaveLength(hand1.length - 1 + Math.min(4, HAND_LIMIT - (hand1.length - 1)));
    expect(s.seats[1]!.hand.length).toBeLessThanOrEqual(HAND_LIMIT);
  });

  it('座位不連號時，下注與施法仍依座位順時針跳過空位', () => {
    let s = createGame();
    for (let i = 0; i < 4; i++) s = ok(joinSeat(s, `P${i}`));
    s = ok(leaveSeat(s, 1));
    for (const seat of [0, 2, 3]) s = ok(setReady(s, seat, true));
    s = ok(startGame(s, 0, rng, { startSeat: 3 }));
    const order: number[] = [];
    while (s.phase === 'betting') {
      order.push(s.turnSeat);
      s = act(s, s.turnSeat, { type: 'bet', fighters: [0] });
    }
    expect(order).toEqual([3, 0, 2]);
    expect(s.turnSeat).toBe(3);
    s = act(s, 3, { type: 'pass' });
    expect(s.turnSeat).toBe(0);
    s = act(s, 0, { type: 'pass' });
    expect(s.turnSeat).toBe(2);
  });

  it('2 人局在開局紀錄標示二人實驗模式，3 人局不標示', () => {
    expect(newGame(2).log.some((e) => e.text.includes('二人實驗模式'))).toBe(true);
    expect(newGame(3).log.some((e) => e.text.includes('二人實驗模式'))).toBe(false);
  });
});

describe('逐卡例外（p12、p13、p16、p18）', () => {
  it('p12 Detect Magic：窺視算一次行動，輪到下一位且不算 PASS；沒有手牌只能 PASS', () => {
    let s = betAll(newGame(3), {});
    s = setHand(s, 0, ['cheer']);
    s = act(s, 0, { type: 'peek', discardUid: 's0-0', fighter: 0 });
    expect(s.turnSeat).toBe(1);
    expect(s.seats[0]!.passed).toBe(false);
    expect(s.seats[0]!.hand).toHaveLength(0);
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    expect(applyAction(s, 0, { type: 'peek', discardUid: 's0-0', fighter: 1 }, rng).ok).toBe(false);
    s = act(s, 0, { type: 'pass' });
    expect(s.phase).toBe('refresh');
  });

  it('p13 解除：鬥士身上的持續咒語一起棄置，賞金回到牌面', () => {
    let s = setJudge(newGame(2), 'novice'); // 上限 6、解除
    s = betAll(s, { 0: [4], 1: [4] });
    s = setHand(s, 0, ['crowd', 'titan']);
    s = setHand(s, 1, ['vigor']);
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    s = act(s, 1, { type: 'cast', cardUid: 's1-0', target: { kind: 'fighter', index: 0 } });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 0 } });
    s = passAll(s);
    const f0 = s.lastResult!.fighters[0];
    expect(f0).toMatchObject({ mana: 7, overLimit: true, judgement: 'dispel', finalPower: 10, prize: 2 });
    expect(s.fighters[0].spells).toEqual([]);
    expect(s.discard.map((c) => c.defId)).toEqual(expect.arrayContaining(['crowd', 'titan', 'vigor']));
  });

  it('p16 Discarding Enduring Spells：換掉裁判時，裁判身上的持續咒語一起棄置', () => {
    let s = setJudge(newGame(2), 'fan');
    s = betAll(s, {});
    s = setHand(s, 0, ['bribe', 'gate']);
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'judge' } });
    expect(effectiveManaLimit(s)).toBe(getJudge('fan').manaLimit + 3);
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'judge' } });
    expect(s.judge!.defId).not.toBe('fan');
    expect(s.judge!.spells).toEqual([]);
    expect(effectiveManaLimit(s)).toBe(getJudge(s.judge!.defId).manaLimit);
    expect(s.discard.map((c) => c.defId)).toEqual(['bribe', 'gate']);
  });

  it('p18 Dispel Magic：不能取消剛施放的一次性支援咒語（它已不在場上）', () => {
    let s = betAll(setJudge(newGame(2), 'fan'), {});
    s = setHand(s, 0, ['insight']);
    s = setHand(s, 1, ['unweave']);
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'none' } });
    const r = applyAction(s, 1, { type: 'cast', cardUid: 's1-0', target: { kind: 'boardSpell', uid: 's0-0' } }, rng);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('場上沒有這張咒語');
  });

  it('現況：裁判牌庫用完時把用過的裁判洗回再用（規則書 p15 只說用過的裁判本局不再使用，沒寫用完怎麼辦）', () => {
    let s = newGame(2);
    const seen: string[] = [];
    for (let i = 0; i < 9; i++) {
      seen.push(s.judge!.defId);
      const draft = structuredClone(s);
      draft.judge = { defId: 'iron', spells: [] }; // 上限 8、退場
      draft.usedJudges = draft.usedJudges.filter((id) => id !== 'iron');
      s = draft;
      s = betAll(s, {});
      s = setHand(s, 0, ['colossus', 'colossus', 'colossus', 'colossus', 'colossus']); // 6 + 4 > 上限 8
      s = setHand(s, 1, ['titan', 'titan', 'titan', 'titan', 'titan']);
      for (let k = 0; k < 10; k++) {
        const seat = s.turnSeat;
        const f = Math.floor(k / 2);
        s = act(s, seat, { type: 'cast', cardUid: `s${seat}-${f}`, target: { kind: 'fighter', index: f } });
      }
      s = passAll(s);
      expect(s.lastResult!.winner).toBeNull();
      s = act(s, 0, { type: 'refresh', discardUids: [] });
      s = act(s, 1, { type: 'refresh', discardUids: [] });
      expect(s.round).toBe(1);
    }
    seen.push(s.judge!.defId);
    expect(seen).toHaveLength(10); // 牌庫只有 8 位裁判
    expect(seen.every((id) => getJudge(id) !== undefined)).toBe(true);
  });
});
