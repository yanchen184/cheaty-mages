import { chooseBotAction } from '../src/shared/bot';
import { getFighter } from '../src/shared/cards';
import { addBot, applyAction, createGame, finalRanking, joinSeat, setReady, startGame } from '../src/shared/engine';
import { mulberry32 } from '../src/shared/rng';
import { FIGHTER_SLOTS, type GameAction, type GameState, type Rng, type Target } from '../src/shared/types';
import { viewFor, type GameView } from '../src/shared/view';
import { ok } from './helpers';

export type Policy = 'smart' | 'random';

/** 弱基準：只做合法但隨機的選擇（隨機押 1–3 號、隨機出牌與目標、隨機 PASS）。 */
export function chooseRandomAction(view: GameView, rng: Rng): GameAction | null {
  const seat = view.mySeat;
  if (seat === null) return null;
  const me = view.seats[seat];
  if (!me || view.paused) return null;
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rng() * xs.length)];
  if (view.phase === 'betting') {
    if (view.turnSeat !== seat || view.myBet !== null) return null;
    const count = 1 + Math.floor(rng() * 3);
    const order = [...Array(FIGHTER_SLOTS).keys()].sort(() => rng() - 0.5);
    return { type: 'bet', fighters: order.slice(0, count) };
  }
  if (view.phase === 'refresh') {
    if (me.refreshed) return null;
    return { type: 'refresh', discardUids: view.myHand.filter(() => rng() < 0.25).map((c) => c.uid) };
  }
  if (view.phase !== 'casting' || view.turnSeat !== seat || me.passed) return null;
  if (view.myHand.length === 0 || rng() < 0.3) return { type: 'pass' };
  const card = pick(view.myHand);
  const targets: Target[] = [
    ...view.fighters.map((_, index) => ({ kind: 'fighter' as const, index })),
    ...view.seats.flatMap((s) => (s ? [{ kind: 'player' as const, seat: s.seat }] : [])),
    { kind: 'judge' },
    { kind: 'none' },
  ];
  return { type: 'cast', cardUid: card.uid, target: pick(targets) };
}

export interface GameRecord {
  players: number;
  policies: Policy[];
  /** 每個座位的勝分：唯一第一名得 1，並列第一名平分。 */
  winShare: number[];
  firstStartSeat: number;
  actions: number;
  roundsPlayed: number;
  replays: number;
  rejectedRandom: number;
  rejectedSmart: string[];
  castsPerPlayerRound: number[];
  upsets: number;
  decidedRounds: number;
  betSizes: number[];
  castSpells: string[];
  finalGold: number[];
}

const MAX_STEPS = 6000;

export function playGame(policies: Policy[], seed: number): GameRecord {
  const rng = mulberry32(seed);
  let s = createGame();
  s = ok(joinSeat(s, 'Host'));
  for (let i = 1; i < policies.length; i++) s = ok(addBot(s, 0));
  s = ok(setReady(s, 0, true));
  s = ok(startGame(s, 0, rng));
  const record: GameRecord = {
    players: policies.length,
    policies,
    winShare: policies.map(() => 0),
    firstStartSeat: s.startSeat,
    actions: 0,
    roundsPlayed: 0,
    replays: 0,
    rejectedRandom: 0,
    rejectedSmart: [],
    castsPerPlayerRound: [],
    upsets: 0,
    decidedRounds: 0,
    betSizes: [],
    castSpells: [],
    finalGold: [],
  };
  let roundCasts = 0;
  while (s.phase !== 'finished') {
    if (record.actions > MAX_STEPS) throw new Error(`seed ${seed} 超過 ${MAX_STEPS} 步未結束`);
    const actors = s.phase === 'refresh' ? s.seats.flatMap((p) => (p && !p.refreshed ? [p.seat] : [])) : [s.turnSeat];
    for (const seat of actors) {
      const policy = policies[seat];
      const view = viewFor(s, seat);
      const action = policy === 'smart' ? chooseBotAction(view, rng) : chooseRandomAction(view, rng);
      if (!action) throw new Error(`seed ${seed} 座位 ${seat} 在 ${s.phase} 沒有行動`);
      const before: GameState = s;
      const r = applyAction(s, seat, action, rng);
      record.actions += 1;
      if (!r.ok) {
        if (policy === 'smart') record.rejectedSmart.push(`${s.phase}:${action.type}:${r.error}`);
        else record.rejectedRandom += 1;
        const fallback: GameAction = s.phase === 'casting' ? { type: 'pass' } : { type: 'refresh', discardUids: [] };
        s = ok(applyAction(s, seat, fallback, rng));
      } else {
        s = r.state;
        if (action.type === 'bet') record.betSizes.push(action.fighters.length);
        if (action.type === 'cast' || action.type === 'peek') roundCasts += 1;
        if (action.type === 'cast' && policy === 'smart') {
          record.castSpells.push(before.seats[seat]!.hand.find((c) => c.uid === action.cardUid)!.defId);
        }
      }
      if (before.phase === 'casting' && s.phase !== 'casting') noteRound(record, s, roundCasts);
      if (before.phase === 'casting' && s.phase !== 'casting') roundCasts = 0;
    }
  }
  const ranking = finalRanking(s);
  const top = ranking.filter((r) => r.rank === 1);
  for (const r of top) record.winShare[r.seat] = 1 / top.length;
  record.finalGold = policies.map((_, seat) => s.seats[seat]!.gold);
  return record;
}

function noteRound(record: GameRecord, s: GameState, casts: number): void {
  const result = s.lastResult!;
  record.roundsPlayed += 1;
  if (!result.counted) record.replays += 1;
  record.castsPerPlayerRound.push(casts / record.players);
  if (result.winner === null) return;
  record.decidedRounds += 1;
  const strongest = Math.max(...result.fighters.map((f) => getFighter(f.defId).power));
  if (getFighter(result.fighters[result.winner].defId).power !== strongest) record.upsets += 1;
}

export interface Metrics {
  games: number;
  actionsPerGame: { min: number; p50: number; p95: number; max: number };
  roundsPerGame: { mean: number; max: number };
  replayRate: number;
  castsPerPlayerRound: number;
  upsetRate: number;
  rejectedSmart: number;
  betSizeShare: Record<string, number>;
  spellEntropy: number;
  distinctSpellsCast: number;
}

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

export function summarize(records: GameRecord[], spellKinds: number): Metrics {
  const actions = records.map((r) => r.actions).sort((a, b) => a - b);
  const rounds = records.map((r) => r.roundsPlayed);
  const totalRounds = rounds.reduce((a, b) => a + b, 0);
  const casts = records.flatMap((r) => r.castsPerPlayerRound);
  const bets = records.flatMap((r) => r.betSizes);
  const spells = records.flatMap((r) => r.castSpells);
  const counts = new Map<string, number>();
  for (const id of spells) counts.set(id, (counts.get(id) ?? 0) + 1);
  const entropy = [...counts.values()].reduce((h, c) => {
    const p = c / spells.length;
    return h - p * Math.log2(p);
  }, 0);
  const decided = records.reduce((a, r) => a + r.decidedRounds, 0);
  return {
    games: records.length,
    actionsPerGame: { min: actions[0], p50: quantile(actions, 0.5), p95: quantile(actions, 0.95), max: actions[actions.length - 1] },
    roundsPerGame: { mean: totalRounds / records.length, max: Math.max(...rounds) },
    replayRate: records.reduce((a, r) => a + r.replays, 0) / totalRounds,
    castsPerPlayerRound: casts.reduce((a, b) => a + b, 0) / casts.length,
    upsetRate: records.reduce((a, r) => a + r.upsets, 0) / decided,
    rejectedSmart: records.reduce((a, r) => a + r.rejectedSmart.length, 0),
    betSizeShare: Object.fromEntries([1, 2, 3].map((n) => [n, bets.filter((b) => b === n).length / bets.length])),
    spellEntropy: spells.length ? entropy / Math.log2(spellKinds) : 0,
    distinctSpellsCast: counts.size,
  };
}

/** 依座位策略統計勝分比例；seatShare[i] = 座位 i 的平均勝分。 */
export function seatShare(records: GameRecord[]): number[] {
  const n = records[0].players;
  return [...Array(n).keys()].map((seat) => records.reduce((a, r) => a + r.winShare[seat], 0) / records.length);
}

export function policyShare(records: GameRecord[], policy: Policy): number {
  const total = records.reduce((a, r) => a + r.policies.reduce((b, p, seat) => b + (p === policy ? r.winShare[seat] : 0), 0), 0);
  return total / records.length;
}

/** 起始玩家（第 1 場先手）拿下整局的平均勝分。 */
export function firstPlayerShare(records: GameRecord[]): number {
  return records.reduce((a, r) => a + r.winShare[r.firstStartSeat], 0) / records.length;
}
