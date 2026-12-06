import { describe, expect, it } from 'vitest';
import { getJudge } from '../src/shared/cards';
import { applyAction, createGame, effectiveManaLimit, joinSeat, leaveSeat, setReady, startGame } from '../src/shared/engine';
import { HAND_LIMIT, REFRESH_DRAW, START_GOLD, START_HAND, type GameState, type Rng } from '../src/shared/types';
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

  // p15：上一場的裁判棄置，本局不再使用；p20 摘要第 9 步：不重洗裁判，每場翻一位新裁判。
  // 規則書沒寫裁判牌庫用完怎麼辦（三場制正常打不完 8 位，只有「全員退場不計場次」會一直重打）。
  // 以下兩支釘住現況，規則沒依據前不改引擎。

  /** 2 人局、裁判牌庫只放 judges；每場兩人輪流在每位鬥士身上各施放泰坦之力，每位鬥士 12 魔力，三位退場裁判（上限 ≤10）都會讓全員退場、本場不計。 */
  function ejectEveryone(s: GameState, finalRng: Rng = rng): GameState {
    let cur = betAll(s, {});
    cur = setHand(cur, 0, Array(8).fill('titan'));
    cur = setHand(cur, 1, Array(8).fill('titan'));
    for (let k = 0; k < 15; k++) {
      const seat = cur.turnSeat;
      cur = act(cur, seat, { type: 'cast', cardUid: `s${seat}-${Math.floor(k / 2)}`, target: { kind: 'fighter', index: k % 5 } });
    }
    cur = passAll(cur);
    expect(cur.lastResult!.winner).toBeNull();
    expect(cur.lastResult!.counted).toBe(false);
    cur = act(cur, 0, { type: 'refresh', discardUids: [] });
    return ok(applyAction(cur, 1, { type: 'refresh', discardUids: [] }, finalRng));
  }

  it('現況：場與場之間裁判牌庫用完時，用過的裁判依使用順序循序回到牌庫，不洗牌（p15 用過不再用、p20 不重洗裁判，用完的情況規則書沒寫）', () => {
    const order = ['warden', 'boss', 'iron']; // 上限 10／7／8，都判退場
    let s = newGame(2, { judges: order });
    const seen = [s.judge!.defId];
    s = ejectEveryone(s);
    seen.push(s.judge!.defId);
    s = ejectEveryone(s);
    seen.push(s.judge!.defId);
    expect(seen).toEqual(order);
    expect(s.judgeDeck).toEqual([]);
    expect(s.usedJudges).toEqual(['warden', 'boss']);
    expect(s.round).toBe(1);

    // 第三場結束：牌庫空，usedJudges 原序成為新牌庫。換兩種亂數來源結果一樣，證明這一步沒有洗牌。
    for (const finalRng of [() => 0, () => 0.999]) {
      const next = ejectEveryone(s, finalRng);
      expect(next.judge!.defId).toBe('warden');
      expect(next.judgeDeck).toEqual(['boss', 'iron']);
      expect(next.usedJudges).toEqual([]);
    }
  });

  it('現況：場中用換班令換裁判、裁判牌庫已空時，用過的裁判（不含被換掉的這位）洗牌後再翻（規則書沒寫）', () => {
    const castGate = (s: GameState, seat: number, swapRng: Rng): GameState => {
      const r = applyAction(setHand(s, seat, ['gate']), seat, { type: 'cast', cardUid: `s${seat}-0`, target: { kind: 'judge' } }, swapRng);
      return ok(r);
    };
    // fan／elder／iron 都沒有禁令，換班令（禁咒）不算違規。
    let s = betAll(newGame(2, { judges: ['fan', 'elder', 'iron'] }), {});
    s = castGate(s, 0, rng);
    s = castGate(s, 1, rng);
    expect(s.judge!.defId).toBe('iron');
    expect(s.judgeDeck).toEqual([]);
    expect(s.usedJudges).toEqual(['fan', 'elder']);

    // 洗牌依亂數：rng=0 交換兩張、rng→1 不交換，翻到的裁判不同；被換掉的 iron 留在用過區。
    const low = castGate(s, 0, () => 0);
    const high = castGate(s, 0, () => 0.999);
    expect([low.judge!.defId, ...low.judgeDeck]).toEqual(['elder', 'fan']);
    expect([high.judge!.defId, ...high.judgeDeck]).toEqual(['fan', 'elder']);
    for (const r of [low, high]) expect(r.usedJudges).toEqual(['iron']);
  });
});
