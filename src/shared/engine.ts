import {
  BAN_LABEL,
  FIGHTERS,
  JUDGES,
  getFighter,
  getJudge,
  getSpell,
  isBanned,
  spellDeckIds,
  type SpellDef,
} from './cards';
import { shuffle } from './rng';
import {
  FIGHTER_SLOTS,
  FOUL_COST,
  HAND_LIMIT,
  MAX_NAME_LENGTH,
  MAX_SEATS,
  MIN_PLAYERS,
  REFRESH_DRAW,
  START_GOLD,
  START_HAND,
  TOTAL_ROUNDS,
  type CardInst,
  type DeckKind,
  type EngineResult,
  type FighterResult,
  type GameAction,
  type GameOptions,
  type GameState,
  type PayoutResult,
  type PlacedSpell,
  type PlayerState,
  type Rng,
  type RoundResult,
  type Target,
} from './types';

export interface FixedDecks {
  spells?: string[];
  fighters?: string[];
  judges?: string[];
  startSeat?: number;
}

const fail = (error: string): EngineResult => ({ ok: false, error });

export function createGame(options: Partial<GameOptions> = {}): GameState {
  return {
    version: 0,
    phase: 'lobby',
    hostSeat: null,
    seats: Array.from({ length: MAX_SEATS }, () => null),
    round: 0,
    startSeat: 0,
    turnSeat: 0,
    spellDeck: [],
    fighterDeck: [],
    judgeDeck: [],
    usedJudges: [],
    discard: [],
    fighters: [],
    judge: null,
    lastResult: null,
    log: [],
    lastShuffle: null,
    options: { allEjectedCountsAsRound: false, ...options },
    uidCounter: 0,
    logCounter: 0,
  };
}

export function occupiedSeats(state: GameState): number[] {
  return state.seats.flatMap((p, i) => (p ? [i] : []));
}

export function playerCount(state: GameState): number {
  return occupiedSeats(state).length;
}

function player(state: GameState, seat: number): PlayerState {
  const p = state.seats[seat];
  if (!p) throw new Error(`seat ${seat} empty`);
  return p;
}

function nextSeat(state: GameState, from: number, eligible: (p: PlayerState) => boolean): number | null {
  for (let step = 1; step <= MAX_SEATS; step++) {
    const seat = (from + step) % MAX_SEATS;
    const p = state.seats[seat];
    if (p && eligible(p)) return seat;
  }
  return null;
}

function addLog(state: GameState, text: string): void {
  state.logCounter += 1;
  state.log = [...state.log, { n: state.logCounter, text }].slice(-60);
}

function commit(draft: GameState): EngineResult {
  draft.version += 1;
  return { ok: true, state: draft };
}

function noteShuffle(draft: GameState, deck: DeckKind, count: number): void {
  const version = draft.version + 1;
  const prev = draft.lastShuffle ?? null;
  if (prev && prev.version === version) {
    draft.lastShuffle = { ...prev, decks: [...prev.decks.filter((d) => d.deck !== deck), { deck, count }] };
  } else {
    draft.lastShuffle = { seq: (prev?.seq ?? 0) + 1, version, decks: [{ deck, count }] };
  }
}

/**
 * 裁判牌庫用完時，用過的裁判洗牌後成為新牌庫（場間由尊上決定、場中換班令沿用）。
 * 剛下場的裁判留在用過區，不會立刻再被翻到；只剩它一位時才放回。
 */
function refillJudgeDeck(draft: GameState, outgoing: string | null, rng: Rng): void {
  const rest = draft.usedJudges.filter((id) => id !== outgoing);
  const pool = rest.length > 0 ? rest : draft.usedJudges;
  draft.judgeDeck = shuffle(pool, rng);
  draft.usedJudges = draft.usedJudges.filter((id) => !pool.includes(id));
  noteShuffle(draft, 'judge', draft.judgeDeck.length);
  addLog(draft, `裁判牌庫用完：用過的 ${pool.length} 位裁判洗牌後重新抽取`);
}

function nameOf(state: GameState, seat: number): string {
  return state.seats[seat]?.name ?? `座位 ${seat + 1}`;
}

function drawSpells(state: GameState, p: PlayerState, count: number): number {
  const room = Math.max(0, HAND_LIMIT - p.hand.length);
  const n = Math.min(count, room, state.spellDeck.length);
  p.hand = [...p.hand, ...state.spellDeck.slice(0, n)];
  state.spellDeck = state.spellDeck.slice(n);
  return n;
}

// ---------- lobby ----------

export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (name.length === 0 || [...name].length > MAX_NAME_LENGTH) return null;
  return name;
}

export function joinSeat(state: GameState, rawName: unknown): { ok: true; state: GameState; seat: number } | { ok: false; error: string } {
  if (state.phase !== 'lobby') return { ok: false, error: '遊戲已開始，只有原座位玩家能重新連線' };
  const name = sanitizeName(rawName);
  if (!name) return { ok: false, error: `暱稱需 1–${MAX_NAME_LENGTH} 字` };
  const seat = state.seats.findIndex((s) => s === null);
  if (seat === -1) return { ok: false, error: '房間已滿（最多 4 人）' };
  const draft = structuredClone(state);
  draft.seats[seat] = {
    seat,
    name,
    gold: START_GOLD,
    hand: [],
    ready: false,
    connected: true,
    passed: false,
    bet: null,
    foulUsed: false,
    refreshed: false,
    peeks: [],
    zone: [],
    bot: false,
  };
  if (draft.hostSeat === null) draft.hostSeat = seat;
  addLog(draft, `${name} 入座 ${seat + 1} 號位`);
  draft.version += 1;
  return { ok: true, state: draft, seat };
}

export function leaveSeat(state: GameState, seat: number): EngineResult {
  if (state.phase !== 'lobby') return fail('遊戲進行中不能離座');
  if (!state.seats[seat]) return fail('座位是空的');
  const draft = structuredClone(state);
  const name = nameOf(draft, seat);
  draft.seats[seat] = null;
  addLog(draft, `${name} 離座`);
  const humans = humanSeats(draft);
  if (humans.length === 0) {
    for (const s of occupiedSeats(draft)) draft.seats[s] = null;
  }
  if (draft.hostSeat === seat || humans.length === 0) draft.hostSeat = humans.length ? humans[0] : null;
  return commit(draft);
}

export function setReady(state: GameState, seat: number, ready: boolean): EngineResult {
  if (state.phase !== 'lobby') return fail('只能在大廳切換準備');
  if (!state.seats[seat]) return fail('你不在座位上');
  if (player(state, seat).bot) return fail('電腦玩家固定為已準備');
  const draft = structuredClone(state);
  player(draft, seat).ready = ready;
  return commit(draft);
}

export function addBot(state: GameState, seat: number): EngineResult {
  if (state.phase !== 'lobby') return fail('只能在大廳新增電腦玩家');
  if (state.hostSeat !== seat) return fail('只有房主能新增電腦玩家');
  const free = state.seats.findIndex((s) => s === null);
  if (free === -1) return fail('房間已滿（最多 4 人）');
  const draft = structuredClone(state);
  const used = new Set(occupiedSeats(draft).map((s) => player(draft, s).name));
  let n = 1;
  while (used.has(`電腦 ${n}`)) n += 1;
  const name = `電腦 ${n}`;
  draft.seats[free] = {
    seat: free,
    name,
    gold: START_GOLD,
    hand: [],
    ready: true,
    connected: true,
    passed: false,
    bet: null,
    foulUsed: false,
    refreshed: false,
    peeks: [],
    zone: [],
    bot: true,
  };
  addLog(draft, `${name} 入座 ${free + 1} 號位`);
  return commit(draft);
}

export function removeBot(state: GameState, seat: number, target: number): EngineResult {
  if (state.phase !== 'lobby') return fail('只能在大廳移除電腦玩家');
  if (state.hostSeat !== seat) return fail('只有房主能移除電腦玩家');
  if (!state.seats[target]?.bot) return fail('該座位不是電腦玩家');
  return leaveSeat(state, target);
}

export function humanSeats(state: GameState): number[] {
  return occupiedSeats(state).filter((s) => !player(state, s).bot);
}

export function setConnected(state: GameState, seat: number, connected: boolean): EngineResult {
  if (!state.seats[seat]) return fail('座位是空的');
  if (player(state, seat).connected === connected) return { ok: true, state };
  const draft = structuredClone(state);
  player(draft, seat).connected = connected;
  addLog(draft, `${nameOf(draft, seat)} ${connected ? '重新連線' : '斷線，對局暫停等待重連'}`);
  return commit(draft);
}

export function startCondition(state: GameState): string | null {
  const seats = occupiedSeats(state);
  if (state.phase !== 'lobby') return '遊戲已開始';
  if (seats.length < MIN_PLAYERS) return `至少需要 ${MIN_PLAYERS} 人`;
  if (humanSeats(state).length === 0) return '至少需要一位真人玩家';
  if (seats.some((s) => !player(state, s).ready)) return '所有人都要按準備';
  if (seats.some((s) => !player(state, s).connected)) return '有玩家離線';
  return null;
}

/** 終局後由房主把同一桌人帶回準備室：座位、暱稱、電腦玩家保留，金幣與牌全部重置，真人要重新按準備。 */
export function rematch(state: GameState, seat: number): EngineResult {
  if (state.phase !== 'finished') return fail('整局結束後才能再來一局');
  if (state.hostSeat !== seat) return fail('只有房主能開新的一局');
  const fresh = createGame(state.options);
  const draft: GameState = {
    ...fresh,
    version: state.version,
    hostSeat: state.hostSeat,
    log: state.log,
    logCounter: state.logCounter,
    seats: state.seats.map((p) =>
      p
        ? {
            ...p,
            gold: START_GOLD,
            hand: [],
            ready: p.bot,
            passed: false,
            bet: null,
            foulUsed: false,
            refreshed: false,
            peeks: [],
            zone: [],
          }
        : null,
    ),
  };
  addLog(draft, `${nameOf(draft, seat)} 開了新的一局，請大家重新準備`);
  return commit(draft);
}

export function startGame(state: GameState, seat: number, rng: Rng, fixed: FixedDecks = {}): EngineResult {
  if (state.hostSeat !== seat) return fail('只有房主能開局');
  const blocker = startCondition(state);
  if (blocker) return fail(blocker);
  const draft = structuredClone(state);
  const spellIds = fixed.spells ?? shuffle(spellDeckIds(), rng);
  draft.spellDeck = spellIds.map((defId) => {
    draft.uidCounter += 1;
    return { uid: `c${draft.uidCounter}`, defId };
  });
  draft.fighterDeck = fixed.fighters ?? shuffle(FIGHTERS.map((f) => f.id), rng);
  draft.judgeDeck = fixed.judges ?? shuffle(JUDGES.map((j) => j.id), rng);
  draft.discard = [];
  draft.usedJudges = [];
  noteShuffle(draft, 'spell', draft.spellDeck.length);
  noteShuffle(draft, 'fighter', draft.fighterDeck.length);
  noteShuffle(draft, 'judge', draft.judgeDeck.length);
  for (const s of occupiedSeats(draft)) {
    const p = player(draft, s);
    p.gold = START_GOLD;
    p.hand = [];
    drawSpells(draft, p, START_HAND);
  }
  const seats = occupiedSeats(draft);
  const start = fixed.startSeat ?? seats[Math.floor(rng() * seats.length)];
  draft.round = 1;
  addLog(draft, `遊戲開始（${seats.length} 人${seats.length === 2 ? '，二人實驗模式' : ''}）`);
  beginRound(draft, start, rng, null);
  return commit(draft);
}

function beginRound(draft: GameState, startSeat: number, rng: Rng, outgoingJudge: string | null): void {
  draft.startSeat = startSeat;
  draft.turnSeat = startSeat;
  draft.phase = 'betting';
  draft.lastResult = null;
  if (draft.judgeDeck.length === 0) refillJudgeDeck(draft, outgoingJudge, rng);
  const fighterIds = draft.fighterDeck.slice(0, FIGHTER_SLOTS);
  draft.fighterDeck = draft.fighterDeck.slice(FIGHTER_SLOTS);
  draft.fighters = fighterIds.map((defId) => ({ defId, spells: [], ejected: false }));
  const judgeId = draft.judgeDeck[0];
  draft.judgeDeck = draft.judgeDeck.slice(1);
  draft.judge = { defId: judgeId, spells: [] };
  for (const s of occupiedSeats(draft)) {
    const p = player(draft, s);
    p.passed = false;
    p.bet = null;
    p.foulUsed = false;
    p.refreshed = false;
    p.peeks = [];
    p.zone = [];
  }
  addLog(draft, `第 ${draft.round} 場開始，起始玩家：${nameOf(draft, startSeat)}；裁判：${getJudge(judgeId).name}`);
}

// ---------- in-game actions ----------

export function pausedBy(state: GameState): string | null {
  if (state.phase === 'lobby' || state.phase === 'finished') return null;
  const offline = occupiedSeats(state).filter((s) => !player(state, s).connected);
  return offline.length ? offline.map((s) => nameOf(state, s)).join('、') : null;
}

export function applyAction(state: GameState, seat: number, action: GameAction, rng: Rng): EngineResult {
  if (!state.seats[seat]) return fail('你不在這張牌桌');
  const paused = pausedBy(state);
  if (paused) return fail(`對局暫停中，等待 ${paused} 重新連線`);
  switch (action.type) {
    case 'bet':
      return placeBet(state, seat, action.fighters);
    case 'cast':
      return castSpell(state, seat, action.cardUid, action.target, action.payFoul === true, rng);
    case 'peek':
      return peek(state, seat, action.discardUid, action.fighter);
    case 'pass':
      return passTurn(state, seat);
    case 'refresh':
      return refresh(state, seat, action.discardUids, rng);
    default:
      return fail('未知的動作');
  }
}

function placeBet(state: GameState, seat: number, fighters: unknown): EngineResult {
  if (state.phase !== 'betting') return fail('現在不是下注階段');
  if (state.turnSeat !== seat) return fail(`還沒輪到你下注，目前是 ${nameOf(state, state.turnSeat)}`);
  if (!Array.isArray(fighters)) return fail('下注格式錯誤');
  const picks = fighters as unknown[];
  if (picks.length < 1 || picks.length > 3) return fail('請選 1–3 個不同號碼');
  if (!picks.every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < FIGHTER_SLOTS)) return fail('號碼必須是 1–5');
  if (new Set(picks).size !== picks.length) return fail('號碼不能重複');
  const draft = structuredClone(state);
  player(draft, seat).bet = [...(picks as number[])].sort((a, b) => a - b);
  addLog(draft, `${nameOf(draft, seat)} 下注了 ${picks.length} 個號碼`);
  const next = nextSeat(draft, seat, (p) => p.bet === null);
  if (next === null) {
    draft.phase = 'casting';
    draft.turnSeat = draft.startSeat;
    addLog(draft, `全員下注完成，施法開始：${nameOf(draft, draft.startSeat)} 先行`);
  } else {
    draft.turnSeat = next;
  }
  return commit(draft);
}

function checkCastingTurn(state: GameState, seat: number): string | null {
  if (state.phase !== 'casting') return '現在不是施法階段';
  if (player(state, seat).passed) return '你已 PASS，本場不能再行動';
  if (state.turnSeat !== seat) return `還沒輪到你，目前是 ${nameOf(state, state.turnSeat)}`;
  return null;
}

export function findBoardSpell(state: GameState, uid: string): { zone: PlacedSpell[]; spell: PlacedSpell } | null {
  const zones: PlacedSpell[][] = [
    ...state.fighters.map((f) => f.spells),
    ...(state.judge ? [state.judge.spells] : []),
    ...state.seats.flatMap((p) => (p ? [p.zone] : [])),
  ];
  for (const zone of zones) {
    const spell = zone.find((s) => s.uid === uid);
    if (spell) return { zone, spell };
  }
  return null;
}

export function validateTarget(state: GameState, def: SpellDef, target: Target): string | null {
  if (!target || typeof target !== 'object') return '缺少目標';
  if (target.kind !== def.target) {
    const want = { fighter: '鬥士', player: '玩家', judge: '裁判', boardSpell: '場上正面咒語', none: '不需目標' }[def.target];
    return `「${def.name}」的目標必須是${want}`;
  }
  switch (target.kind) {
    case 'fighter':
      if (!Number.isInteger(target.index) || target.index < 0 || target.index >= state.fighters.length) return '沒有這位鬥士';
      return null;
    case 'player':
      if (!Number.isInteger(target.seat) || !state.seats[target.seat]) return '沒有這位玩家';
      return null;
    case 'judge':
      if (!state.judge) return '沒有裁判';
      if (def.effect.kind === 'swapJudge' && state.judgeDeck.length === 0 && state.usedJudges.length === 0) return '裁判牌庫已空';
      return null;
    case 'boardSpell': {
      const found = typeof target.uid === 'string' ? findBoardSpell(state, target.uid) : null;
      if (!found) return '場上沒有這張咒語';
      if (found.spell.faceDown) return '只能指定正面的咒語';
      return null;
    }
    case 'none':
      return null;
    default:
      return '目標格式錯誤';
  }
}

function castSpell(state: GameState, seat: number, cardUid: string, target: Target, payFoul: boolean, rng: Rng): EngineResult {
  const turnError = checkCastingTurn(state, seat);
  if (turnError) return fail(turnError);
  const card = player(state, seat).hand.find((c) => c.uid === cardUid);
  if (!card) return fail('手上沒有這張牌');
  const def = getSpell(card.defId);
  const judge = getJudge(state.judge!.defId);
  let foul = false;
  if (isBanned(def, judge)) {
    const reason = `裁判「${judge.name}」禁止${judge.bans.map((b) => BAN_LABEL[b]).join('、')}`;
    if (state.round !== TOTAL_ROUNDS) return fail(`${reason}；第三場才可付 ${FOUL_COST} 金幣違規使用`);
    if (!payFoul) return fail(`${reason}；第三場可勾選付 ${FOUL_COST} 金幣違規使用`);
    if (player(state, seat).foulUsed) return fail('本場已使用過一次違規咒語');
    if (player(state, seat).gold < FOUL_COST) return fail(`金幣不足 ${FOUL_COST}，不能違規使用`);
    foul = true;
  }
  const targetError = validateTarget(state, def, target);
  if (targetError) return fail(targetError);

  const draft = structuredClone(state);
  const me = player(draft, seat);
  me.hand = me.hand.filter((c) => c.uid !== cardUid);
  if (foul) {
    me.gold -= FOUL_COST;
    me.foulUsed = true;
  }
  const placed: PlacedSpell = { uid: card.uid, defId: card.defId, ownerSeat: seat, faceDown: def.type === 'enchant', foul };
  const who = nameOf(draft, seat);
  const foulText = foul ? `（付 ${FOUL_COST} 金幣違規使用）` : '';

  if (def.type === 'enchant') {
    const t = target as { kind: 'fighter'; index: number };
    draft.fighters[t.index].spells = [...draft.fighters[t.index].spells, placed];
    addLog(draft, `${who} 在 ${t.index + 1} 號鬥士旁放下一張覆蓋咒語${foulText}`);
  } else if (def.type === 'direct') {
    const t = target as { kind: 'fighter'; index: number };
    draft.fighters[t.index].spells = [...draft.fighters[t.index].spells, placed];
    addLog(draft, `${who} 對 ${t.index + 1} 號鬥士施放「${def.name}」${foulText}`);
  } else if (def.enduring) {
    if (target.kind === 'fighter') {
      draft.fighters[target.index].spells = [...draft.fighters[target.index].spells, placed];
      addLog(draft, `${who} 對 ${target.index + 1} 號鬥士施放持續咒語「${def.name}」${foulText}`);
    } else if (target.kind === 'player') {
      const tp = player(draft, target.seat);
      tp.zone = [...tp.zone, placed];
      addLog(draft, `${who} 對玩家 ${tp.name} 施放持續咒語「${def.name}」${foulText}`);
    } else if (target.kind === 'judge') {
      draft.judge!.spells = [...draft.judge!.spells, placed];
      addLog(draft, `${who} 對裁判施放持續咒語「${def.name}」${foulText}`);
    }
  } else {
    resolveSupport(draft, seat, def, placed, target, rng);
    addLog(draft, `${who} 施放支援咒語「${def.name}」${foulText}`);
  }
  advanceCasting(draft, seat);
  return commit(draft);
}

function removeBoardSpell(draft: GameState, uid: string): PlacedSpell | null {
  for (const f of draft.fighters) {
    const hit = f.spells.find((s) => s.uid === uid);
    if (hit) {
      f.spells = f.spells.filter((s) => s.uid !== uid);
      return hit;
    }
  }
  if (draft.judge) {
    const hit = draft.judge.spells.find((s) => s.uid === uid);
    if (hit) {
      draft.judge.spells = draft.judge.spells.filter((s) => s.uid !== uid);
      return hit;
    }
  }
  for (const p of draft.seats) {
    const hit = p?.zone.find((s) => s.uid === uid);
    if (p && hit) {
      p.zone = p.zone.filter((s) => s.uid !== uid);
      return hit;
    }
  }
  return null;
}

function toDiscard(draft: GameState, cards: CardInst[]): void {
  draft.discard = [...draft.discard, ...cards.map(({ uid, defId }) => ({ uid, defId }))];
}

function resolveSupport(draft: GameState, seat: number, def: SpellDef, card: PlacedSpell, target: Target, rng: Rng): void {
  const effect = def.effect;
  if (effect.kind === 'dispelSpell' && target.kind === 'boardSpell') {
    const removed = removeBoardSpell(draft, target.uid);
    if (removed) {
      toDiscard(draft, [removed]);
      addLog(draft, `「${getSpell(removed.defId).name}」被拆解，進入棄牌堆`);
    }
  } else if (effect.kind === 'draw') {
    const n = drawSpells(draft, player(draft, seat), effect.amount);
    addLog(draft, `${nameOf(draft, seat)} 抽了 ${n} 張牌`);
  } else if (effect.kind === 'swapJudge' && draft.judge) {
    toDiscard(draft, draft.judge.spells);
    draft.usedJudges = [...draft.usedJudges, draft.judge.defId];
    if (draft.judgeDeck.length === 0) refillJudgeDeck(draft, draft.judge.defId, rng);
    const next = draft.judgeDeck[0];
    draft.judgeDeck = draft.judgeDeck.slice(1);
    draft.judge = { defId: next, spells: [] };
    addLog(draft, `裁判更換為「${getJudge(next).name}」`);
  }
  toDiscard(draft, [card]);
}

function peek(state: GameState, seat: number, discardUid: string, fighter: number): EngineResult {
  const turnError = checkCastingTurn(state, seat);
  if (turnError) return fail(turnError);
  if (!Number.isInteger(fighter) || fighter < 0 || fighter >= state.fighters.length) return fail('沒有這位鬥士');
  const card = player(state, seat).hand.find((c) => c.uid === discardUid);
  if (!card) return fail('要棄置的牌不在手上');
  const draft = structuredClone(state);
  const me = player(draft, seat);
  me.hand = me.hand.filter((c) => c.uid !== discardUid);
  toDiscard(draft, [card]);
  const hidden = draft.fighters[fighter].spells.filter((s) => s.faceDown).map((s) => s.defId);
  me.peeks = [...me.peeks, { fighter, cards: hidden }];
  addLog(draft, `${nameOf(draft, seat)} 棄一張牌，窺視 ${fighter + 1} 號鬥士的覆蓋咒語`);
  advanceCasting(draft, seat);
  return commit(draft);
}

function passTurn(state: GameState, seat: number): EngineResult {
  const turnError = checkCastingTurn(state, seat);
  if (turnError) return fail(turnError);
  const draft = structuredClone(state);
  player(draft, seat).passed = true;
  addLog(draft, `${nameOf(draft, seat)} PASS`);
  advanceCasting(draft, seat);
  return commit(draft);
}

function advanceCasting(draft: GameState, from: number): void {
  const next = nextSeat(draft, from, (p) => !p.passed);
  if (next === null) {
    resolveRound(draft);
  } else {
    draft.turnSeat = next;
  }
}

// ---------- resolution ----------

export function effectiveManaLimit(state: GameState): number {
  if (!state.judge) return 0;
  const base = getJudge(state.judge.defId).manaLimit;
  return state.judge.spells.reduce((sum, s) => {
    const e = getSpell(s.defId).effect;
    return e.kind === 'judgeLimit' ? sum + e.amount : sum;
  }, base);
}

export function fighterMana(spells: PlacedSpell[]): number {
  return spells.reduce((sum, s) => sum + getSpell(s.defId).mana, 0);
}

export function fighterPower(defId: string, spells: PlacedSpell[]): number {
  const f = getFighter(defId);
  const sign = f.undead ? -1 : 1;
  return spells.reduce((sum, s) => {
    const e = getSpell(s.defId).effect;
    return e.kind === 'power' ? sum + sign * e.amount : sum;
  }, f.power);
}

export function payoutFor(bet: number[], winner: number | null, prize: number): { base: number; label: string; hit: boolean } {
  const label = bet.length === 1 ? '單押 ×2' : bet.length === 2 ? '雙押 ×1' : '三押 ×½（向上取整）';
  if (winner === null || !bet.includes(winner)) return { base: 0, label, hit: false };
  const base = bet.length === 1 ? prize * 2 : bet.length === 2 ? prize : Math.ceil(prize / 2);
  return { base, label, hit: true };
}

function resolveRound(draft: GameState): void {
  for (const f of draft.fighters) f.spells = f.spells.map((s) => ({ ...s, faceDown: false }));
  addLog(draft, '全員 PASS，翻開所有覆蓋咒語');
  const judge = getJudge(draft.judge!.defId);
  const limit = effectiveManaLimit(draft);

  const fighterResults: FighterResult[] = draft.fighters.map((f, index) => {
    const mana = fighterMana(f.spells);
    const overLimit = mana > limit;
    const sign = getFighter(f.defId).undead ? -1 : 1;
    const applied = !overLimit;
    const spells = f.spells.map((s) => {
      const e = getSpell(s.defId).effect;
      return {
        defId: s.defId,
        ownerSeat: s.ownerSeat,
        foul: s.foul,
        power: applied && e.kind === 'power' ? sign * e.amount : 0,
        prize: applied && e.kind === 'fighterPrize' ? e.amount : 0,
      };
    });
    let judgement: FighterResult['judgement'] = 'none';
    if (overLimit) {
      judgement = judge.judgement;
      if (judge.judgement === 'dispel') {
        toDiscard(draft, f.spells);
        f.spells = [];
      } else {
        f.ejected = true;
      }
    }
    const fighterDef = getFighter(f.defId);
    const prize = f.spells.reduce((sum, s) => {
      const e = getSpell(s.defId).effect;
      return e.kind === 'fighterPrize' ? sum + e.amount : sum;
    }, fighterDef.prize);
    return {
      index,
      defId: f.defId,
      mana,
      overLimit,
      judgement,
      basePower: fighterDef.power,
      finalPower: f.ejected ? null : fighterPower(f.defId, f.spells),
      prize: f.ejected ? fighterDef.prize : prize,
      spells,
    };
  });

  const alive = fighterResults.filter((r) => r.finalPower !== null);
  let winner: number | null = null;
  let tie = false;
  if (alive.length) {
    const best = [...alive].sort((a, b) => b.finalPower! - a.finalPower! || b.basePower - a.basePower)[0];
    winner = best.index;
    tie = alive.filter((r) => r.finalPower === best.finalPower).length > 1;
  }
  const prize = winner === null ? 0 : fighterResults[winner].prize;

  const payouts: PayoutResult[] = occupiedSeats(draft).map((seat) => {
    const p = player(draft, seat);
    const bet = p.bet ?? [];
    const { base, label, hit } = payoutFor(bet, winner, prize);
    const modifier = p.zone.reduce((sum, s) => {
      const e = getSpell(s.defId).effect;
      return e.kind === 'playerPrize' ? sum + e.amount : sum;
    }, 0);
    const total = hit ? Math.max(0, base + modifier) : 0;
    p.gold += total;
    return { seat, bet, hit, multiplierLabel: label, base, modifier: hit ? modifier : 0, total, goldAfter: p.gold };
  });

  const counted = winner !== null || draft.options.allEjectedCountsAsRound;
  const result: RoundResult = {
    round: draft.round,
    counted,
    judgeId: draft.judge!.defId,
    baseManaLimit: judge.manaLimit,
    manaLimit: limit,
    tie,
    fighters: fighterResults,
    winner,
    payouts,
  };
  draft.lastResult = result;
  if (winner === null) {
    addLog(draft, `所有鬥士退場，本場全員 0 分${counted ? '' : '，本場不計入場次'}`);
  } else {
    addLog(draft, `${winner + 1} 號「${getFighter(fighterResults[winner].defId).name}」獲勝，賞金 ${prize}`);
  }

  const finished = counted && draft.round >= TOTAL_ROUNDS;
  if (finished) {
    draft.phase = 'finished';
    addLog(draft, '三場結束，最終排名揭曉');
  } else {
    draft.phase = 'refresh';
    for (const s of occupiedSeats(draft)) player(draft, s).refreshed = false;
  }
}

function refresh(state: GameState, seat: number, discardUids: unknown, rng: Rng): EngineResult {
  if (state.phase !== 'refresh') return fail('現在不是補牌階段');
  if (player(state, seat).refreshed) return fail('你已完成補牌');
  if (!Array.isArray(discardUids) || !discardUids.every((u) => typeof u === 'string')) return fail('棄牌格式錯誤');
  const ids = new Set(discardUids as string[]);
  const me0 = player(state, seat);
  if (ids.size !== discardUids.length || [...ids].some((u) => !me0.hand.some((c) => c.uid === u))) return fail('只能棄自己手上的牌');
  const draft = structuredClone(state);
  const me = player(draft, seat);
  toDiscard(draft, me.hand.filter((c) => ids.has(c.uid)));
  me.hand = me.hand.filter((c) => !ids.has(c.uid));
  const drawn = drawSpells(draft, me, REFRESH_DRAW);
  me.refreshed = true;
  addLog(draft, `${me.name} 棄 ${ids.size} 張、補 ${drawn} 張`);
  if (occupiedSeats(draft).every((s) => player(draft, s).refreshed)) endRound(draft, rng);
  return commit(draft);
}

function endRound(draft: GameState, rng: Rng): void {
  const fighterIds = draft.fighters.map((f) => f.defId);
  for (const f of draft.fighters) toDiscard(draft, f.spells);
  for (const s of occupiedSeats(draft)) toDiscard(draft, player(draft, s).zone);
  const outgoingJudge = draft.judge?.defId ?? null;
  if (draft.judge) {
    toDiscard(draft, draft.judge.spells);
    draft.usedJudges = [...draft.usedJudges, draft.judge.defId];
  }
  draft.fighterDeck = shuffle([...draft.fighterDeck, ...fighterIds], rng);
  noteShuffle(draft, 'fighter', draft.fighterDeck.length);
  if (draft.lastResult?.counted) draft.round += 1;
  const seats = occupiedSeats(draft);
  const maxGold = Math.max(...seats.map((s) => player(draft, s).gold));
  const leaders = seats.filter((s) => player(draft, s).gold === maxGold);
  const start = leaders[Math.floor(rng() * leaders.length)];
  beginRound(draft, start, rng, outgoingJudge);
}

export interface Ranking {
  seat: number;
  name: string;
  gold: number;
  handCount: number;
  rank: number;
}

export function finalRanking(state: GameState): Ranking[] {
  const rows = occupiedSeats(state).map((seat) => {
    const p = player(state, seat);
    return { seat, name: p.name, gold: p.gold, handCount: p.hand.length, rank: 0 };
  });
  const sorted = [...rows].sort((a, b) => b.gold - a.gold || b.handCount - a.handCount);
  return sorted.map((r, i) => {
    const firstEqual = sorted.findIndex((o) => o.gold === r.gold && o.handCount === r.handCount);
    return { ...r, rank: (firstEqual === -1 ? i : firstEqual) + 1 };
  });
}
