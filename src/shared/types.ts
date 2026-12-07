export const MAX_SEATS = 4;
export const MIN_PLAYERS = 2;
export const HAND_LIMIT = 8;
export const START_HAND = 8;
export const START_GOLD = 2;
export const REFRESH_DRAW = 4;
export const TOTAL_ROUNDS = 3;
export const FOUL_COST = 2;
export const FIGHTER_SLOTS = 5;
export const MAX_NAME_LENGTH = 20;

export type Phase = 'lobby' | 'betting' | 'casting' | 'refresh' | 'finished';

export interface CardInst {
  uid: string;
  defId: string;
}

export interface PlacedSpell extends CardInst {
  ownerSeat: number;
  faceDown: boolean;
  foul: boolean;
}

export interface FighterSlot {
  defId: string;
  spells: PlacedSpell[];
  ejected: boolean;
}

export interface JudgeSlot {
  defId: string;
  spells: PlacedSpell[];
}

export interface Peek {
  fighter: number;
  cards: string[];
}

export interface PlayerState {
  seat: number;
  name: string;
  gold: number;
  hand: CardInst[];
  ready: boolean;
  connected: boolean;
  passed: boolean;
  bet: number[] | null;
  foulUsed: boolean;
  refreshed: boolean;
  peeks: Peek[];
  zone: PlacedSpell[];
  /** 電腦玩家由伺服器代為行動，永遠是已準備、在線。 */
  bot: boolean;
}

export type Target =
  | { kind: 'fighter'; index: number }
  | { kind: 'player'; seat: number }
  | { kind: 'judge' }
  | { kind: 'boardSpell'; uid: string }
  | { kind: 'none' };

export type GameAction =
  | { type: 'bet'; fighters: number[] }
  | { type: 'cast'; cardUid: string; target: Target; payFoul?: boolean }
  | { type: 'peek'; discardUid: string; fighter: number }
  | { type: 'pass' }
  | { type: 'refresh'; discardUids: string[] };

export interface FighterResult {
  index: number;
  defId: string;
  mana: number;
  overLimit: boolean;
  judgement: 'none' | 'dispel' | 'eject';
  basePower: number;
  finalPower: number | null;
  prize: number;
  /** power／prize：該咒語實際計入的戰力與賞金增減（亡靈已反轉；被解除或退場時為 0）。 */
  spells: { defId: string; ownerSeat: number; foul: boolean; power: number; prize: number }[];
}

export interface PayoutResult {
  seat: number;
  bet: number[];
  hit: boolean;
  multiplierLabel: string;
  base: number;
  modifier: number;
  total: number;
  goldAfter: number;
}

export interface RoundResult {
  round: number;
  counted: boolean;
  judgeId: string;
  baseManaLimit: number;
  manaLimit: number;
  /** 最高最終戰力不只一位，勝者由基礎戰力決定。 */
  tie: boolean;
  fighters: FighterResult[];
  winner: number | null;
  payouts: PayoutResult[];
}

export interface LogEntry {
  n: number;
  text: string;
}

export type DeckKind = 'spell' | 'fighter' | 'judge';

/** 一次狀態轉換裡洗過的牌庫。只記牌庫種類與洗完的張數，不含牌序。 */
export interface ShuffleEvent {
  seq: number;
  /** 洗牌後狀態的 version，同一次轉換的多次洗牌併成一筆。 */
  version: number;
  decks: { deck: DeckKind; count: number }[];
}

export interface GameOptions {
  allEjectedCountsAsRound: boolean;
}

export interface GameState {
  version: number;
  phase: Phase;
  hostSeat: number | null;
  seats: (PlayerState | null)[];
  round: number;
  startSeat: number;
  turnSeat: number;
  spellDeck: CardInst[];
  fighterDeck: string[];
  judgeDeck: string[];
  usedJudges: string[];
  discard: CardInst[];
  fighters: FighterSlot[];
  judge: JudgeSlot | null;
  lastResult: RoundResult | null;
  log: LogEntry[];
  /** 舊存檔沒有這個欄位，讀取時當成 null。 */
  lastShuffle: ShuffleEvent | null;
  options: GameOptions;
  uidCounter: number;
  logCounter: number;
}

export type Rng = () => number;

export type EngineResult = { ok: true; state: GameState } | { ok: false; error: string };
