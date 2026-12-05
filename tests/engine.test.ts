import { describe, expect, it } from 'vitest';
import { applyAction, createGame, finalRanking, joinSeat, payoutFor, setReady, startGame } from '../src/shared/engine';
import { viewFor } from '../src/shared/view';
import { HAND_LIMIT, type GameState } from '../src/shared/types';
import { act, betAll, newGame, ok, passAll, rng, setHand, setJudge } from './helpers';

describe('lobby', () => {
  it('seats up to 4 and rejects the fifth player', () => {
    let s = createGame();
    for (let i = 0; i < 4; i++) s = ok(joinSeat(s, `P${i}`));
    const fifth = joinSeat(s, 'P4');
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.error).toContain('已滿');
  });

  it('starts with 2, 3 or 4 ready players; only host; not before all ready', () => {
    for (const n of [2, 3, 4]) {
      let s = createGame();
      for (let i = 0; i < n; i++) s = ok(joinSeat(s, `P${i}`));
      for (let i = 0; i < n - 1; i++) s = ok(setReady(s, i, true));
      expect(startGame(s, 0, rng).ok).toBe(false);
      s = ok(setReady(s, n - 1, true));
      expect(startGame(s, 1, rng).ok).toBe(false);
      const started = ok(startGame(s, 0, rng));
      expect(started.phase).toBe('betting');
      for (let i = 0; i < n; i++) expect(started.seats[i]!.hand).toHaveLength(8);
    }
    let solo = ok(joinSeat(createGame(), 'solo'));
    solo = ok(setReady(solo, 0, true));
    expect(startGame(solo, 0, rng).ok).toBe(false);
  });

  it('rejects empty and over-long names', () => {
    expect(joinSeat(createGame(), '   ').ok).toBe(false);
    expect(joinSeat(createGame(), 'x'.repeat(21)).ok).toBe(false);
    expect(joinSeat(createGame(), '長'.repeat(20)).ok).toBe(true);
  });
});

describe('betting', () => {
  it('goes clockwise from the start seat and blocks casting until everyone bet', () => {
    let s = newGame(4, { startSeat: 2 });
    expect(s.turnSeat).toBe(2);
    expect(applyAction(s, 0, { type: 'bet', fighters: [0] }, rng).ok).toBe(false);
    s = act(s, 2, { type: 'bet', fighters: [1] });
    expect(s.turnSeat).toBe(3);
    s = act(s, 3, { type: 'bet', fighters: [1, 2] });
    expect(s.turnSeat).toBe(0);
    expect(applyAction(s, 0, { type: 'pass' }, rng).ok).toBe(false);
    s = act(s, 0, { type: 'bet', fighters: [0, 1, 2] });
    s = act(s, 1, { type: 'bet', fighters: [4] });
    expect(s.phase).toBe('casting');
    expect(s.turnSeat).toBe(2);
    expect(applyAction(s, 2, { type: 'bet', fighters: [0] }, rng).ok).toBe(false);
  });

  it('rejects invalid bets', () => {
    const s = newGame();
    for (const fighters of [[], [0, 1, 2, 3], [0, 0], [5], [-1], [1.5]]) {
      expect(applyAction(s, 0, { type: 'bet', fighters }, rng).ok).toBe(false);
    }
  });

  it('shows bet counts but never other players bet numbers', () => {
    let s = newGame();
    s = act(s, 0, { type: 'bet', fighters: [3] });
    s = act(s, 1, { type: 'bet', fighters: [1, 4] });
    const v2 = viewFor(s, 2);
    expect(v2.seats[0]!.betCount).toBe(1);
    expect(v2.seats[1]!.betCount).toBe(2);
    expect(v2.seats[2]!.betCount).toBeNull();
    expect(v2.myBet).toBeNull();
    const json = JSON.stringify(v2);
    expect(json).not.toMatch(/"bet":/);
    expect(viewFor(s, 0).myBet).toEqual([3]);
    expect(viewFor(s, 1).myBet).toEqual([1, 4]);
  });
});

describe('payout', () => {
  it('pays single ×2, double ×1, triple half rounded up', () => {
    expect(payoutFor([2], 2, 5)).toMatchObject({ base: 10, hit: true });
    expect(payoutFor([1, 2], 2, 5)).toMatchObject({ base: 5, hit: true });
    expect(payoutFor([0, 1, 2], 2, 5)).toMatchObject({ base: 3, hit: true });
    expect(payoutFor([0, 1, 2], 2, 4)).toMatchObject({ base: 2, hit: true });
    expect(payoutFor([0], 2, 5)).toMatchObject({ base: 0, hit: false });
    expect(payoutFor([0], null, 5)).toMatchObject({ base: 0, hit: false });
  });

  it('settles a round where everyone passes', () => {
    let s = newGame();
    s = betAll(s, { 0: [0], 1: [0, 1], 2: [0, 1, 2], 3: [3] });
    s = passAll(s);
    expect(s.phase).toBe('refresh');
    expect(s.lastResult!.winner).toBe(0);
    expect(s.seats.map((p) => p!.gold)).toEqual([2 + 4, 2 + 2, 2 + 1, 2]);
    const reveal = viewFor(s, 3).lastResult!.payouts.map((p) => p.bet);
    expect(reveal).toEqual([[0], [0, 1], [0, 1, 2], [3]]);
  });
});

describe('casting legality', () => {
  it('rejects non-current players, unknown cards, illegal targets and banned spells', () => {
    let s = newGame();
    s = setHand(s, 0, ['vigor', 'fortune', 'starfall', 'unweave']);
    s = setJudge(s, 'novice');
    s = betAll(s, {});
    expect(applyAction(s, 1, { type: 'pass' }, rng).ok).toBe(false);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 'nope', target: { kind: 'fighter', index: 0 } }, rng).ok).toBe(false);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'player', seat: 1 } }, rng).ok).toBe(false);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 7 } }, rng).ok).toBe(false);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 0 } }, rng).ok).toBe(false);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-3', target: { kind: 'boardSpell', uid: 'nope' } }, rng).ok).toBe(false);
    const banned = applyAction(s, 0, { type: 'cast', cardUid: 's0-2', target: { kind: 'fighter', index: 0 } }, rng);
    expect(banned.ok).toBe(false);
    if (!banned.ok) expect(banned.error).toContain('禁止');
    const paidEarly = applyAction(s, 0, { type: 'cast', cardUid: 's0-2', target: { kind: 'fighter', index: 0 }, payFoul: true }, rng);
    expect(paidEarly.ok).toBe(false);
    const legal = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    expect(legal.seats[0]!.hand).toHaveLength(3);
    expect(legal.turnSeat).toBe(1);
  });

  it('third round allows one paid banned spell per player, costing 2 gold', () => {
    let s = newGame();
    s = { ...s, round: 3 };
    s = setHand(s, 0, ['starfall', 'colossus']);
    s = setHand(s, 1, ['starfall']);
    s = setJudge(s, 'novice');
    s = betAll(s, {});
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } }, rng).ok).toBe(false);
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 }, payFoul: true });
    expect(s.seats[0]!.gold).toBe(0);
    expect(s.fighters[0].spells[0]).toMatchObject({ defId: 'starfall', foul: true, faceDown: false });
    s = { ...structuredClone(s), seats: s.seats.map((p, i) => (i === 1 ? { ...p!, gold: 1 } : p)) };
    const poor = applyAction(s, 1, { type: 'cast', cardUid: 's1-0', target: { kind: 'fighter', index: 0 }, payFoul: true }, rng);
    expect(poor.ok).toBe(false);
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    s = act(s, 3, { type: 'pass' });
    s = { ...structuredClone(s), seats: s.seats.map((p, i) => (i === 0 ? { ...p!, gold: 5 } : p)) };
    const second = applyAction(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 }, payFoul: true }, rng);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toContain('一次');
  });

  it('PASS ends a player actions for the round', () => {
    let s = newGame();
    s = setHand(s, 0, ['cheer']);
    s = betAll(s, {});
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    expect(s.turnSeat).toBe(3);
    expect(applyAction(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } }, rng).ok).toBe(false);
  });
});

describe('hidden information', () => {
  it('peek reveals one fighter face-down cards only to the peeker', () => {
    let s = newGame();
    s = setHand(s, 0, ['hex', 'titan']);
    s = setHand(s, 1, ['spark', 'cheer']);
    s = betAll(s, {});
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 2 } });
    s = act(s, 1, { type: 'peek', discardUid: 's1-0', fighter: 2 });
    expect(s.seats[1]!.hand).toHaveLength(1);
    expect(s.discard.map((c) => c.defId)).toContain('spark');
    expect(viewFor(s, 1).myPeeks).toEqual([{ fighter: 2, cards: ['hex'] }]);
    for (const viewer of [2, 3, null]) {
      const v = viewFor(s, viewer);
      expect(v.myPeeks).toEqual([]);
      expect(JSON.stringify(v.fighters)).not.toContain('hex');
      expect(v.fighters[2].spells).toEqual([{ faceDown: true, ownerSeat: 0 }]);
    }
    expect(viewFor(s, 0).fighters[2].spells[0]).toMatchObject({ defId: 'hex', mine: true });
    const other = JSON.stringify(viewFor(s, 2));
    expect(other).not.toContain('s0-1');
    expect(other).not.toContain('titan');
  });
});

describe('resolution', () => {
  it('mana equal to the limit does not trigger; exceeding ejects', () => {
    let s = newGame(2);
    s = setHand(s, 0, ['titan', 'titan', 'cheer']);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 0 } });
    const equal = passAll(s);
    expect(equal.lastResult!.fighters[0]).toMatchObject({ mana: 8, overLimit: false, judgement: 'none', finalPower: 22 });
    expect(equal.lastResult!.winner).toBe(0);

    const over = passAll(act(s, 0, { type: 'cast', cardUid: 's0-2', target: { kind: 'fighter', index: 0 } }));
    const r = over.lastResult!;
    expect(r.fighters[0]).toMatchObject({ mana: 9, overLimit: true, judgement: 'eject', finalPower: null });
    expect(r.winner).toBe(1);
    expect(over.seats[1]!.gold).toBe(2 + 4);
    expect(over.seats[0]!.gold).toBe(2);
  });

  it('dispel judge discards the fighter spells and keeps it in the fight', () => {
    let s = newGame(2);
    s = setJudge(s, 'novice');
    s = setHand(s, 0, ['titan', 'titan']);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 1 } });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    s = passAll(s);
    const f1 = s.lastResult!.fighters[1];
    expect(f1).toMatchObject({ mana: 8, overLimit: true, judgement: 'dispel', finalPower: 9 });
    expect(s.lastResult!.winner).toBe(0);
    expect(s.discard.filter((c) => c.defId === 'titan')).toHaveLength(2);
  });

  it('equal final power is won by the higher base power; undead reverses spells', () => {
    let s = newGame(2, { fighters: ['knight', 'lich', 'golem', 'imp', 'slime', 'wyrm', 'wolf', 'wisp', 'archer', 'minotaur'] });
    s = setJudge(s, 'fan');
    s = setHand(s, 0, ['iron-skin', 'spark', 'hex']);
    s = betAll(s, { 0: [1], 1: [0] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    s = act(s, 0, { type: 'cast', cardUid: 's0-2', target: { kind: 'fighter', index: 1 } });
    s = passAll(s);
    const [knight, lich, golem] = s.lastResult!.fighters;
    expect(knight.finalPower).toBe(12);
    expect(lich.finalPower).toBe(5 + 2 + 3);
    expect(golem.finalPower).toBe(9);
    expect(s.lastResult!.winner).toBe(0);

    let t = newGame(2, { fighters: ['knight', 'golem', 'imp', 'slime', 'wyrm', 'lich', 'wolf', 'wisp', 'archer', 'minotaur'] });
    t = setJudge(t, 'fan');
    t = setHand(t, 0, ['cheer', 'spark']);
    t = betAll(t, { 0: [0], 1: [1] });
    t = act(t, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    t = act(t, 1, { type: 'pass' });
    t = act(t, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 4 } });
    t = passAll(t);
    expect(t.lastResult!.fighters[0].finalPower).toBe(10);
    expect(t.lastResult!.fighters[4].finalPower).toBe(8);
    expect(t.lastResult!.fighters[1].finalPower).toBe(9);
    const tie = newGame(2, { fighters: ['golem', 'wyrm', 'imp', 'slime', 'knight', 'lich', 'wolf', 'wisp', 'archer', 'minotaur'] });
    let u = setJudge(tie, 'fan');
    u = setHand(u, 0, ['cheer']);
    u = betAll(u, { 0: [0], 1: [1] });
    u = act(u, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    u = passAll(u);
    expect(u.lastResult!.fighters[0].finalPower).toBe(11);
    expect(u.lastResult!.fighters[1].finalPower).toBe(10);
    expect(u.lastResult!.winner).toBe(0);
    let w = setJudge(tie, 'fan');
    w = setHand(w, 0, ['spark', 'spark']);
    w = betAll(w, { 0: [0], 1: [1] });
    w = act(w, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 1 } });
    w = act(w, 1, { type: 'pass' });
    w = act(w, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 0 } });
    w = passAll(w);
    expect(w.lastResult!.fighters[0].finalPower).toBe(7);
    expect(w.lastResult!.fighters[1].finalPower).toBe(8);
    expect(w.lastResult!.winner).toBe(1);
  });

  it('breaks an exact power tie by base power', () => {
    let s = newGame(2);
    s = setJudge(s, 'fan');
    s = setHand(s, 0, ['cheer']);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 1 } });
    s = act(s, 1, { type: 'pass' });
    s = passAll(s);
    expect(s.lastResult!.fighters[0].finalPower).toBe(10);
    expect(s.lastResult!.fighters[1].finalPower).toBe(11);
    expect(s.lastResult!.winner).toBe(1);

    let t = newGame(2);
    t = setJudge(t, 'fan');
    t = setHand(t, 0, ['spark']);
    t = betAll(t, { 0: [0], 1: [1] });
    t = act(t, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    t = passAll(t);
    expect(t.lastResult!.fighters[0].finalPower).toBe(8);
    expect(t.lastResult!.fighters[2].finalPower).toBe(8);
    expect(t.lastResult!.fighters[1].finalPower).toBe(9);
    expect(t.lastResult!.winner).toBe(1);

    let u = newGame(2);
    u = setJudge(u, 'fan');
    u = setHand(u, 0, ['spark', 'spark']);
    u = betAll(u, { 0: [2], 1: [0] });
    u = act(u, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    u = act(u, 1, { type: 'pass' });
    u = act(u, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    u = passAll(u);
    const powers = u.lastResult!.fighters.map((f) => f.finalPower);
    expect(powers).toEqual([8, 7, 8, 7, 6]);
    expect(u.lastResult!.winner).toBe(0);
  });

  it('all fighters ejected: everyone scores 0 and the option decides whether the round counts', () => {
    for (const counts of [true, false]) {
      let s = newGame(2, {}, { allEjectedCountsAsRound: counts });
      s = setJudge(s, 'iron');
      const draft = structuredClone(s);
      draft.fighters = draft.fighters.map((f, i) => ({
        ...f,
        spells: [
          { uid: `x${i}a`, defId: 'stone', ownerSeat: 0, faceDown: true, foul: false },
          { uid: `x${i}b`, defId: 'stone', ownerSeat: 0, faceDown: true, foul: false },
          { uid: `x${i}c`, defId: 'cheer', ownerSeat: 0, faceDown: false, foul: false },
        ],
      }));
      s = betAll(draft, { 0: [0], 1: [1, 2, 3] });
      s = passAll(s);
      expect(s.lastResult!.winner).toBeNull();
      expect(s.lastResult!.counted).toBe(counts);
      expect(s.seats.filter((p) => p !== null).map((p) => p.gold)).toEqual([2, 2]);
      s = act(s, 0, { type: 'refresh', discardUids: [] });
      s = act(s, 1, { type: 'refresh', discardUids: [] });
      expect(s.round).toBe(counts ? 2 : 1);
    }
  });

  it('all fighters ejected does not count as a round by default (rulebook p.16)', () => {
    expect(createGame().options.allEjectedCountsAsRound).toBe(false);
  });

  it('default rule: all-ejected rounds replay the same round number, including round 3, and play continues normally', () => {
    const ejectAll = (st: GameState): GameState => {
      const draft = setJudge(st, 'iron');
      draft.fighters = draft.fighters.map((f, i) => ({
        ...f,
        spells: ['stone', 'stone', 'cheer'].map((defId, k) => ({ uid: `e${st.version}-${i}-${k}`, defId, ownerSeat: 0, faceDown: defId === 'stone', foul: false })),
      }));
      return draft;
    };
    const refreshAll = (st: GameState): GameState =>
      [0, 1].reduce((cur, seat) => (cur.phase === 'refresh' ? act(cur, seat, { type: 'refresh', discardUids: [] }) : cur), st);

    let s = newGame(2);
    s.round = 3;
    for (let replay = 0; replay < 2; replay++) {
      const fightersBefore = s.fighters.map((f) => f.defId);
      const judgeBefore = s.judge!.defId;
      s = passAll(betAll(ejectAll(s), { 0: [0], 1: [1] }));
      expect(s.lastResult!.winner).toBeNull();
      expect(s.lastResult!.counted).toBe(false);
      expect(s.phase).toBe('refresh');
      s = refreshAll(s);
      expect(s.round).toBe(3);
      expect(s.phase).toBe('betting');
      expect(s.fighters.map((f) => f.defId)).not.toEqual(fightersBefore);
      expect(s.fighters.every((f) => !f.ejected && f.spells.length === 0)).toBe(true);
      expect(s.judge!.defId).not.toBe(judgeBefore);
      expect(s.seats.filter((p) => p !== null).every((p) => p.bet === null && !p.passed)).toBe(true);
    }

    s = passAll(betAll(setJudge(s, 'iron'), { 0: [0], 1: [1] }));
    expect(s.lastResult!.counted).toBe(true);
    expect(s.phase).toBe('finished');
    expect(s.round).toBe(3);
  });

  it('現況：第三場全員淘汰重打時，違規次數重置，可再付 2 金幣違規一次（規則書未定，待尊上決定）', () => {
    const withGold = (st: GameState, gold: number): GameState => ({
      ...structuredClone(st),
      seats: st.seats.map((p, i) => (i === 0 ? { ...p!, gold } : p)),
    });
    let s = newGame(2);
    s.round = 3;
    s = withGold(setJudge(setHand(s, 0, ['starfall']), 'novice'), 10);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 }, payFoul: true });
    expect(s.seats[0]!.foulUsed).toBe(true);

    const ejected = setJudge(s, 'iron');
    ejected.fighters = ejected.fighters.map((f, i) => ({
      ...f,
      spells: ['stone', 'stone', 'cheer'].map((defId, k) => ({ uid: `r${i}-${k}`, defId, ownerSeat: 0, faceDown: defId === 'stone', foul: false })),
    }));
    s = passAll(ejected);
    expect(s.lastResult!.counted).toBe(false);
    s = act(act(s, 0, { type: 'refresh', discardUids: [] }), 1, { type: 'refresh', discardUids: [] });
    expect(s.round).toBe(3);
    expect(s.seats[0]!.foulUsed).toBe(false);

    s = withGold(setJudge(setHand(s, 0, ['starfall']), 'novice'), 5);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 }, payFoul: true });
    expect(s.seats[0]!.gold).toBe(3);
    expect(s.fighters[0].spells[0]).toMatchObject({ defId: 'starfall', foul: true });
  });

  it('player-targeted enduring spells sit in that player zone and modify only a hit', () => {
    let s = newGame(3);
    s = setHand(s, 0, ['fortune', 'jinx']);
    s = betAll(s, { 0: [1], 1: [0], 2: [0] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'player', seat: 1 } });
    expect(s.seats[1]!.zone.map((z) => z.defId)).toEqual(['fortune']);
    expect(s.fighters.every((f) => f.spells.length === 0)).toBe(true);
    expect(viewFor(s, 2).seats[1]!.zone[0]).toMatchObject({ faceDown: false, defId: 'fortune' });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'player', seat: 2 } });
    s = passAll(s);
    const pay = s.lastResult!.payouts;
    expect(pay[1]).toMatchObject({ base: 4, modifier: 2, total: 6 });
    expect(pay[2]).toMatchObject({ base: 4, modifier: -2, total: 2 });
    expect(pay[0]).toMatchObject({ hit: false, total: 0 });
  });

  it('a removed support spell goes to the discard pile; unweave removes a face-up spell', () => {
    let s = newGame(2);
    s = setHand(s, 0, ['cheer', 'insight']);
    s = setHand(s, 1, ['unweave']);
    s = betAll(s, {});
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 3 } });
    s = act(s, 1, { type: 'cast', cardUid: 's1-0', target: { kind: 'boardSpell', uid: 's0-0' } });
    expect(s.fighters[3].spells).toEqual([]);
    expect(s.discard.map((c) => c.defId)).toEqual(['cheer', 'unweave']);
    const before = s.seats[0]!.hand.length;
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'none' } });
    expect(s.seats[0]!.hand.length).toBe(before - 1 + 2);
  });
});

describe('settlement breakdown', () => {
  const sumsUp = (s: GameState) => {
    for (const f of s.lastResult!.fighters) {
      if (f.finalPower === null) continue;
      expect(f.basePower + f.spells.reduce((n, sp) => n + sp.power, 0)).toBe(f.finalPower);
    }
  };

  it('per-spell power adds up to the final power, with undead reversed', () => {
    let s = newGame(2, { fighters: ['knight', 'lich', 'golem', 'imp', 'slime', 'wyrm', 'wolf', 'wisp', 'archer', 'minotaur'] });
    s = setJudge(s, 'fan');
    s = setHand(s, 0, ['iron-skin', 'spark', 'hex']);
    s = betAll(s, { 0: [1], 1: [0] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    s = act(s, 0, { type: 'cast', cardUid: 's0-2', target: { kind: 'fighter', index: 1 } });
    s = passAll(s);
    sumsUp(s);
    const lich = s.lastResult!.fighters[1];
    expect(lich.spells.every((sp) => sp.power > 0)).toBe(true);
    expect(lich.spells.reduce((n, sp) => n + sp.power, 0)).toBe(5);
  });

  it('dispelled and ejected spells count 0; limits and gold after are reported', () => {
    let s = newGame(2);
    s = setJudge(s, 'novice');
    s = setHand(s, 0, ['titan', 'titan']);
    s = betAll(s, { 0: [0], 1: [1] });
    s = act(s, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 1 } });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    s = passAll(s);
    const r = s.lastResult!;
    expect(r.fighters[1].spells).toHaveLength(2);
    expect(r.fighters[1].spells.every((sp) => sp.power === 0 && sp.prize === 0)).toBe(true);
    expect(r.baseManaLimit).toBe(r.manaLimit);
    expect(r.tie).toBe(false);
    sumsUp(s);
    for (const p of r.payouts) expect(p.goldAfter).toBe(s.seats[p.seat]!.gold);
  });

  it('flags a tie only when the top final power is shared', () => {
    let t = newGame(2);
    t = setJudge(t, 'fan');
    t = setHand(t, 0, ['spark']);
    t = betAll(t, { 0: [0], 1: [1] });
    t = act(t, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    t = passAll(t);
    expect(t.lastResult!.tie).toBe(false);

    let u = newGame(2);
    u = setJudge(u, 'fan');
    u = setHand(u, 0, ['spark', 'spark']);
    u = betAll(u, { 0: [2], 1: [0] });
    u = act(u, 0, { type: 'cast', cardUid: 's0-0', target: { kind: 'fighter', index: 0 } });
    u = act(u, 1, { type: 'pass' });
    u = act(u, 0, { type: 'cast', cardUid: 's0-1', target: { kind: 'fighter', index: 1 } });
    u = passAll(u);
    expect(u.lastResult!.winner).toBe(0);
    expect(u.lastResult!.tie).toBe(true);
    sumsUp(u);
  });

  it('all ejected: no tie, every spell counts 0, gold unchanged', () => {
    let s = newGame(2);
    s = setJudge(s, 'iron');
    const draft = structuredClone(s);
    draft.fighters = draft.fighters.map((f, i) => ({
      ...f,
      spells: ['stone', 'stone', 'cheer'].map((defId, k) => ({ uid: `z${i}${k}`, defId, ownerSeat: 0, faceDown: false, foul: false })),
    }));
    s = passAll(betAll(draft, { 0: [0], 1: [1] }));
    const r = s.lastResult!;
    expect(r.winner).toBeNull();
    expect(r.tie).toBe(false);
    expect(r.fighters.every((f) => f.judgement === 'eject' && f.spells.every((sp) => sp.power === 0))).toBe(true);
    expect(r.payouts.map((p) => p.goldAfter)).toEqual([2, 2]);
  });
});

describe('refresh and game end', () => {
  it('discards then draws up to 4 without exceeding 8, three rounds then a ranking', () => {
    let s = newGame(2);
    s = betAll(s, { 0: [0], 1: [4] });
    s = passAll(s);
    expect(s.phase).toBe('refresh');
    const hand0 = s.seats[0]!.hand.map((c) => c.uid);
    s = act(s, 0, { type: 'refresh', discardUids: hand0.slice(0, 5) });
    expect(s.seats[0]!.hand).toHaveLength(7);
    expect(applyAction(s, 0, { type: 'refresh', discardUids: [] }, rng).ok).toBe(false);
    s = act(s, 1, { type: 'refresh', discardUids: [] });
    expect(s.seats[1]!.hand.length).toBeLessThanOrEqual(HAND_LIMIT);
    expect(s.round).toBe(2);
    expect(s.phase).toBe('betting');
    expect(s.startSeat).toBe(0);
    s = passAll(betAll(s, {}));
    s = act(s, 0, { type: 'refresh', discardUids: [] });
    s = act(s, 1, { type: 'refresh', discardUids: [] });
    expect(s.round).toBe(3);
    const hands = s.seats.filter((p) => p !== null).map((p) => p.hand.length);
    s = passAll(betAll(s, {}));
    expect(s.phase).toBe('finished');
    expect(s.seats.filter((p) => p !== null).map((p) => p.hand.length)).toEqual(hands);
    expect(viewFor(s, 0).ranking).not.toBeNull();
  });

  it('現況：咒語牌庫抽完時補牌抽 0 張，棄牌不洗回牌庫（規則書未定，待尊上決定）', () => {
    let s = passAll(betAll(newGame(2), { 0: [0], 1: [4] }));
    expect(s.phase).toBe('refresh');
    const draft = structuredClone(s);
    draft.spellDeck = [];
    s = draft;
    const discardBefore = s.discard.length;
    const hand0 = s.seats[0]!.hand.map((c) => c.uid);
    s = act(s, 0, { type: 'refresh', discardUids: hand0.slice(0, 2) });
    expect(s.seats[0]!.hand).toHaveLength(hand0.length - 2);
    expect(s.spellDeck).toHaveLength(0);
    expect(s.discard.length).toBe(discardBefore + 2);
    s = act(s, 1, { type: 'refresh', discardUids: [] });
    expect(s.phase).toBe('betting');
    expect(s.spellDeck).toHaveLength(0);
    expect(s.discard.length).toBeGreaterThanOrEqual(discardBefore + 2);
  });

  it('judges are not reused within a game', () => {
    let s = newGame(2);
    const seen = [s.judge!.defId];
    for (let r = 0; r < 2; r++) {
      s = passAll(betAll(s, {}));
      s = act(s, 0, { type: 'refresh', discardUids: [] });
      s = act(s, 1, { type: 'refresh', discardUids: [] });
      seen.push(s.judge!.defId);
    }
    expect(new Set(seen).size).toBe(3);
  });

  it('ranks by gold, then remaining hand size, otherwise a shared rank', () => {
    const s = newGame(4);
    const draft = structuredClone(s);
    const golds = [5, 5, 5, 3];
    const hands = [3, 2, 3, 8];
    draft.seats = draft.seats.map((p, i) => ({ ...p!, gold: golds[i], hand: p!.hand.slice(0, hands[i]) }));
    const ranking = finalRanking(draft);
    expect(ranking.map((r) => [r.seat, r.rank])).toEqual([
      [0, 1],
      [2, 1],
      [1, 3],
      [3, 4],
    ]);
  });
});

describe('pause on disconnect', () => {
  it('rejects in-game actions while any seated player is offline', async () => {
    const { setConnected } = await import('../src/shared/engine');
    let s = newGame(2);
    s = ok(setConnected(s, 1, false));
    const r = applyAction(s, 0, { type: 'bet', fighters: [0] }, rng);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('暫停');
    s = ok(setConnected(s, 1, true));
    expect(applyAction(s, 0, { type: 'bet', fighters: [0] }, rng).ok).toBe(true);
  });
});
