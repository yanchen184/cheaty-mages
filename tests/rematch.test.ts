import { describe, expect, it } from 'vitest';
import { addBot, createGame, joinSeat, rematch, setReady, startCondition, startGame } from '../src/shared/engine';
import { parseClientMessage } from '../src/shared/protocol';
import { START_GOLD, type GameState } from '../src/shared/types';
import { act, betAll, ok, passAll, rng } from './helpers';

/** 房主（真人）+ 一位真人 + 一隻電腦，三場打完停在 finished。 */
function finishedGame(): GameState {
  let s = createGame();
  s = ok(joinSeat(s, 'Host'));
  s = ok(joinSeat(s, 'Guest'));
  s = ok(addBot(s, 0));
  s = ok(setReady(s, 0, true));
  s = ok(setReady(s, 1, true));
  s = ok(startGame(s, 0, rng));
  for (let round = 0; round < 3; round++) {
    s = passAll(betAll(s, { 0: [0], 1: [1], 2: [2] }));
    if (s.phase === 'refresh') for (const seat of [0, 1, 2]) s = act(s, seat, { type: 'refresh', discardUids: [] });
  }
  expect(s.phase).toBe('finished');
  return s;
}

describe('再來一局（rematch）', () => {
  it('房主在終局後把同一桌帶回準備室：座位與電腦保留，金幣與牌重置，真人要重新準備', () => {
    const before = finishedGame();
    const s = ok(rematch(before, 0));
    expect(s.phase).toBe('lobby');
    expect(s.hostSeat).toBe(0);
    expect(s.version).toBeGreaterThan(before.version);
    expect(s.round).toBe(0);
    expect(s.lastResult).toBeNull();
    expect(s.fighters).toEqual([]);
    expect(s.spellDeck).toEqual([]);
    const seats = s.seats.filter((p) => p !== null);
    expect(seats.map((p) => [p.name, p.bot, p.ready])).toEqual([
      ['Host', false, false],
      ['Guest', false, false],
      [before.seats[2]!.name, true, true],
    ]);
    for (const p of seats) {
      expect(p.gold).toBe(START_GOLD);
      expect(p.hand).toEqual([]);
      expect(p.zone).toEqual([]);
      expect(p.bet).toBeNull();
      expect([p.passed, p.foulUsed, p.refreshed]).toEqual([false, false, false]);
      expect(p.peeks).toEqual([]);
    }
    expect(s.log.at(-1)?.text).toContain('開了新的一局');
    expect(startCondition(s)).toBe('所有人都要按準備');
  });

  it('重新準備後能直接開下一局', () => {
    let s = ok(rematch(finishedGame(), 0));
    s = ok(setReady(s, 0, true));
    s = ok(setReady(s, 1, true));
    s = ok(startGame(s, 0, rng));
    expect(s.phase).toBe('betting');
    expect(s.round).toBe(1);
  });

  it('非房主或尚未終局時拒絕', () => {
    const done = finishedGame();
    expect(rematch(done, 1)).toEqual({ ok: false, error: '只有房主能開新的一局' });
    let mid = createGame();
    mid = ok(joinSeat(mid, 'Host'));
    mid = ok(addBot(mid, 0));
    mid = ok(setReady(mid, 0, true));
    mid = ok(startGame(mid, 0, rng));
    expect(rematch(mid, 0)).toEqual({ ok: false, error: '整局結束後才能再來一局' });
  });

  it('協定解析 rematch 訊息', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'rematch' }))).toEqual({ t: 'rematch' });
  });
});
