import { describe, expect, it } from 'vitest';
import { chooseBotAction, dropZoneFor } from '../src/shared/bot';
import { addBot, applyAction, createGame, joinSeat, leaveSeat, removeBot, setReady, startCondition, startGame } from '../src/shared/engine';
import { mulberry32 } from '../src/shared/rng';
import type { GameState } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { ok } from './helpers';

function lobbyWithBots(humans: number, bots: number): GameState {
  let s = createGame();
  for (let i = 0; i < humans; i++) s = ok(joinSeat(s, `P${i}`));
  for (let i = 0; i < bots; i++) s = ok(addBot(s, 0));
  return s;
}

function startedWithBots(humans: number, bots: number, seed: number): GameState {
  let s = lobbyWithBots(humans, bots);
  for (let i = 0; i < humans; i++) s = ok(setReady(s, i, true));
  return ok(startGame(s, 0, mulberry32(seed)));
}

/** 所有座位都交給 chooseBotAction 決策；回傳是否每一步都被引擎接受。 */
function autoplay(state: GameState, seed: number): { state: GameState; steps: number; rejected: string[] } {
  const rng = mulberry32(seed);
  const rejected: string[] = [];
  let s = state;
  let steps = 0;
  while (s.phase !== 'finished' && steps < 5000) {
    const actors = s.phase === 'refresh' ? s.seats.filter((p) => p && !p.refreshed).map((p) => p!.seat) : [s.turnSeat];
    for (const seat of actors) {
      const action = chooseBotAction(viewFor(s, seat), rng);
      if (!action) throw new Error(`座位 ${seat} 在 ${s.phase} 沒有行動`);
      const r = applyAction(s, seat, action, rng);
      steps += 1;
      if (!r.ok) {
        rejected.push(`${s.phase}:${action.type}:${r.error}`);
        const fallback = s.phase === 'casting' ? { type: 'pass' as const } : s.phase === 'refresh' ? { type: 'refresh' as const, discardUids: [] } : { type: 'bet' as const, fighters: [0] };
        s = ok(applyAction(s, seat, fallback, rng));
      } else {
        s = r.state;
      }
    }
  }
  return { state: s, steps, rejected };
}

describe('bot seats in the lobby', () => {
  it('adds bots with distinct names, ready and connected, host only', () => {
    let s = lobbyWithBots(2, 0);
    expect(addBot(s, 1).ok).toBe(false);
    s = ok(addBot(s, 0));
    s = ok(addBot(s, 0));
    expect(s.seats.map((p) => p?.name)).toEqual(['P0', 'P1', '電腦 1', '電腦 2']);
    expect(s.seats[2]).toMatchObject({ bot: true, ready: true, connected: true });
    expect(addBot(s, 0).ok).toBe(false);
    expect(setReady(s, 2, false).ok).toBe(false);
  });

  it('removes only bot seats and reuses the freed name', () => {
    let s = lobbyWithBots(1, 2);
    expect(removeBot(s, 0, 0).ok).toBe(false);
    s = ok(removeBot(s, 0, 1));
    expect(s.seats[1]).toBeNull();
    s = ok(addBot(s, 0));
    expect(s.seats[1]?.name).toBe('電腦 1');
  });

  it('needs at least one human and every human ready to start', () => {
    const s = lobbyWithBots(1, 1);
    expect(startCondition(s)).toBe('所有人都要按準備');
    expect(startCondition(ok(setReady(s, 0, true)))).toBeNull();
  });

  it('clears bots when the last human leaves', () => {
    const s = ok(leaveSeat(lobbyWithBots(1, 3), 0));
    expect(s.seats.every((p) => p === null)).toBe(true);
    expect(s.hostSeat).toBeNull();
  });

  it('keeps the host on a human when the host leaves', () => {
    let s = lobbyWithBots(1, 1);
    s = ok(joinSeat(s, 'P2'));
    s = ok(leaveSeat(s, 0));
    expect(s.hostSeat).toBe(2);
    expect(s.seats[1]?.bot).toBe(true);
  });
});

describe('bot decisions', () => {
  it('every bot action is accepted by the engine across 200 seeded 2–4 player games', () => {
    const rejected: string[] = [];
    let steps = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const players = 2 + (seed % 3);
      const r = autoplay(startedWithBots(1, players - 1, seed), seed * 7);
      expect(r.state.phase).toBe('finished');
      expect(r.state.round).toBe(3);
      rejected.push(...r.rejected);
      steps += r.steps;
    }
    expect(steps).toBeGreaterThan(1000);
    expect(rejected).toEqual([]);
  });

  it('bots cast, peek and pass over the games, not only pass', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const rng = mulberry32(seed);
      let s = startedWithBots(1, 3, seed);
      while (s.phase !== 'finished') {
        const seat = s.phase === 'refresh' ? s.seats.find((p) => p && !p.refreshed)!.seat : s.turnSeat;
        const action = chooseBotAction(viewFor(s, seat), rng)!;
        if (action.type === 'cast') kinds.add(`cast:${action.target.kind}`);
        else kinds.add(action.type);
        s = ok(applyAction(s, seat, action, rng));
      }
    }
    for (const k of ['bet', 'pass', 'peek', 'refresh', 'cast:fighter']) expect(kinds.has(k)).toBe(true);
  });

  it('decides from its own view only: changing hidden opponent data does not change the choice', () => {
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = startedWithBots(1, 3, seed);
      const seat = s.turnSeat;
      const altered = structuredClone(s);
      for (const p of altered.seats) {
        if (!p || p.seat === seat) continue;
        p.hand = p.hand.map((c, i) => ({ uid: `x${p.seat}-${i}`, defId: s.seats[seat]!.hand[0]?.defId ?? c.defId }));
      }
      altered.spellDeck = [...altered.spellDeck].reverse();
      expect(viewFor(altered, seat)).toEqual(viewFor(s, seat));
      expect(chooseBotAction(viewFor(altered, seat), mulberry32(seed))).toEqual(chooseBotAction(viewFor(s, seat), mulberry32(seed)));
      checked += 1;
    }
    expect(checked).toBe(40);
  });

  it('returns null when it is not the bot turn or the table is paused', () => {
    const s = startedWithBots(1, 1, 3);
    const other = s.turnSeat === 0 ? 1 : 0;
    expect(chooseBotAction(viewFor(s, other), mulberry32(1))).toBeNull();
    const paused = structuredClone(s);
    paused.seats[other]!.connected = false;
    expect(chooseBotAction(viewFor(paused, s.turnSeat), mulberry32(1))).toBeNull();
  });

  it('maps casts and peeks to the visible drop zone', () => {
    const s = startedWithBots(1, 1, 5);
    const view = viewFor(s, 0);
    expect(dropZoneFor({ type: 'peek', discardUid: 'a', fighter: 2 }, view)).toBe('fighter-2');
    expect(dropZoneFor({ type: 'cast', cardUid: 'a', target: { kind: 'player', seat: 1 } }, view)).toBe('player-1');
    expect(dropZoneFor({ type: 'cast', cardUid: 'a', target: { kind: 'judge' } }, view)).toBe('judge');
    expect(dropZoneFor({ type: 'cast', cardUid: 'a', target: { kind: 'none' } }, view)).toBe('table');
    expect(dropZoneFor({ type: 'pass' }, view)).toBeNull();
  });
});
