import { effectiveManaLimit, finalRanking, pausedBy, startCondition, type Ranking } from './engine';
import {
  TOTAL_ROUNDS,
  type CardInst,
  type GameOptions,
  type LogEntry,
  type Peek,
  type Phase,
  type PlacedSpell,
  type RoundResult,
  type ShuffleEvent,
  type GameState,
} from './types';

export type SpellView =
  | { faceDown: true; ownerSeat: number }
  | { faceDown: true; ownerSeat: number; uid: string; defId: string; mine: true }
  | { faceDown: false; ownerSeat: number; uid: string; defId: string; foul: boolean };

export interface SeatView {
  seat: number;
  name: string;
  gold: number;
  handCount: number;
  ready: boolean;
  connected: boolean;
  passed: boolean;
  betCount: number | null;
  refreshed: boolean;
  foulUsed: boolean;
  zone: SpellView[];
  bot: boolean;
}

export interface FighterView {
  defId: string;
  ejected: boolean;
  spells: SpellView[];
}

export interface GameView {
  version: number;
  phase: Phase;
  round: number;
  totalRounds: number;
  hostSeat: number | null;
  startSeat: number;
  turnSeat: number;
  mySeat: number | null;
  paused: string | null;
  startBlocker: string | null;
  seats: (SeatView | null)[];
  myHand: CardInst[];
  myBet: number[] | null;
  myPeeks: Peek[];
  fighters: FighterView[];
  judge: { defId: string; manaLimit: number; spells: SpellView[] } | null;
  deckCounts: { spells: number; fighters: number; judges: number };
  discard: CardInst[];
  lastResult: RoundResult | null;
  /** 最近一次洗牌：牌庫種類與張數，沒有牌序。 */
  lastShuffle: ShuffleEvent | null;
  ranking: Ranking[] | null;
  log: LogEntry[];
  options: GameOptions;
}

function spellView(s: PlacedSpell, viewer: number | null): SpellView {
  if (!s.faceDown) return { faceDown: false, ownerSeat: s.ownerSeat, uid: s.uid, defId: s.defId, foul: s.foul };
  if (viewer !== null && s.ownerSeat === viewer) return { faceDown: true, ownerSeat: s.ownerSeat, uid: s.uid, defId: s.defId, mine: true };
  return { faceDown: true, ownerSeat: s.ownerSeat };
}

export function viewFor(state: GameState, viewer: number | null): GameView {
  const me = viewer === null ? null : state.seats[viewer];
  return {
    version: state.version,
    phase: state.phase,
    round: state.round,
    totalRounds: TOTAL_ROUNDS,
    hostSeat: state.hostSeat,
    startSeat: state.startSeat,
    turnSeat: state.turnSeat,
    mySeat: me ? viewer : null,
    paused: pausedBy(state),
    startBlocker: state.phase === 'lobby' ? startCondition(state) : null,
    seats: state.seats.map((p) =>
      p
        ? {
            seat: p.seat,
            name: p.name,
            gold: p.gold,
            handCount: p.hand.length,
            ready: p.ready,
            connected: p.connected,
            passed: p.passed,
            betCount: p.bet ? p.bet.length : null,
            refreshed: p.refreshed,
            foulUsed: p.foulUsed,
            zone: p.zone.map((s) => spellView(s, viewer)),
            bot: p.bot,
          }
        : null,
    ),
    myHand: me ? me.hand.map(({ uid, defId }) => ({ uid, defId })) : [],
    myBet: me?.bet ? [...me.bet] : null,
    myPeeks: me ? me.peeks.map((p) => ({ fighter: p.fighter, cards: [...p.cards] })) : [],
    fighters: state.fighters.map((f) => ({ defId: f.defId, ejected: f.ejected, spells: f.spells.map((s) => spellView(s, viewer)) })),
    judge: state.judge
      ? { defId: state.judge.defId, manaLimit: effectiveManaLimit(state), spells: state.judge.spells.map((s) => spellView(s, viewer)) }
      : null,
    deckCounts: { spells: state.spellDeck.length, fighters: state.fighterDeck.length, judges: state.judgeDeck.length },
    discard: state.discard.map(({ uid, defId }) => ({ uid, defId })),
    lastResult: state.lastResult,
    lastShuffle: state.lastShuffle ?? null,
    ranking: state.phase === 'finished' ? finalRanking(state) : null,
    log: state.log,
    options: state.options,
  };
}
