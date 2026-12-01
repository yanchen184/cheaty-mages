import { FIGHTERS } from '../src/shared/cards';
import { applyAction, createGame, joinSeat, setReady, startGame, type FixedDecks } from '../src/shared/engine';
import { mulberry32 } from '../src/shared/rng';
import type { EngineResult, GameAction, GameOptions, GameState } from '../src/shared/types';

export const rng = mulberry32(42);

export function ok(r: EngineResult | { ok: true; state: GameState; seat: number } | { ok: false; error: string }): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** 鬥士 0–4 依序為 wyrm(10/賞2)、golem(9/2)、knight(8/3)、minotaur(7/3)、wolf(6/4)；裁判預設 iron（上限 8、退場、無禁令）。 */
export function newGame(players = 4, fixed: FixedDecks = {}, options: Partial<GameOptions> = {}): GameState {
  let s = createGame(options);
  for (let i = 0; i < players; i++) {
    s = ok(joinSeat(s, `P${i}`));
    s = ok(setReady(s, i, true));
  }
  return ok(
    startGame(s, 0, rng, {
      startSeat: 0,
      fighters: FIGHTERS.map((f) => f.id),
      judges: ['iron', 'elder', 'novice', 'warden', 'nun', 'open', 'boss', 'fan'],
      ...fixed,
    }),
  );
}

export function setHand(s: GameState, seat: number, defIds: string[]): GameState {
  const draft = structuredClone(s);
  draft.seats[seat]!.hand = defIds.map((defId, i) => ({ uid: `s${seat}-${i}`, defId }));
  return draft;
}

export function setJudge(s: GameState, defId: string): GameState {
  const draft = structuredClone(s);
  draft.judge = { defId, spells: [] };
  return draft;
}

export function act(s: GameState, seat: number, action: GameAction): GameState {
  return ok(applyAction(s, seat, action, rng));
}

export function betAll(s: GameState, bets: Record<number, number[]>): GameState {
  let cur = s;
  while (cur.phase === 'betting') cur = act(cur, cur.turnSeat, { type: 'bet', fighters: bets[cur.turnSeat] ?? [0] });
  return cur;
}

export function passAll(s: GameState): GameState {
  let cur = s;
  while (cur.phase === 'casting') cur = act(cur, cur.turnSeat, { type: 'pass' });
  return cur;
}
