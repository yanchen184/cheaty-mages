import { getFighter, getJudge, getSpell, isBanned, type SpellDef } from './cards';
import { FOUL_COST, TOTAL_ROUNDS, type CardInst, type GameAction, type Rng, type Target } from './types';
import type { GameView, SpellView } from './view';

/**
 * 電腦玩家的決策。只讀 viewFor(state, botSeat) 產生的視角，與真人看到的資訊相同。
 * 回傳 null 代表目前不需要這個座位行動。
 */
export function chooseBotAction(view: GameView, rng: Rng): GameAction | null {
  const seat = view.mySeat;
  if (seat === null) return null;
  const me = view.seats[seat];
  if (!me || view.paused) return null;
  switch (view.phase) {
    case 'betting':
      return view.turnSeat === seat && view.myBet === null ? chooseBet(view, rng) : null;
    case 'casting':
      return view.turnSeat === seat && !me.passed ? chooseCasting(view, rng) : null;
    case 'refresh':
      return me.refreshed ? null : chooseRefresh(view, rng);
    default:
      return null;
  }
}

function chooseBet(view: GameView, rng: Rng): GameAction {
  const ranked = view.fighters
    .map((f, i) => ({ i, score: getFighter(f.defId).power + rng() * 4 }))
    .sort((a, b) => b.score - a.score);
  const roll = rng();
  const count = roll < 0.5 ? 1 : roll < 0.85 ? 2 : 3;
  return { type: 'bet', fighters: ranked.slice(0, count).map((r) => r.i) };
}

interface Candidate {
  action: GameAction;
  score: number;
}

function chooseCasting(view: GameView, rng: Rng): GameAction {
  const hand = view.myHand;
  const passChance = Math.min(0.9, 0.2 + (8 - hand.length) * 0.08);
  if (hand.length === 0 || rng() < passChance) return { type: 'pass' };

  const candidates = hand.flatMap((card) => castCandidates(view, card, rng));
  const peekMove = peekCandidate(view, rng);
  if (peekMove) candidates.push(peekMove);
  if (candidates.length === 0) return { type: 'pass' };
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].action;
}

function castCandidates(view: GameView, card: CardInst, rng: Rng): Candidate[] {
  const def = getSpell(card.defId);
  const payFoul = needsFoul(view, def);
  if (payFoul === null) return [];
  const make = (target: Target, value: number): Candidate => ({
    action: { type: 'cast', cardUid: card.uid, target, ...(payFoul ? { payFoul: true } : {}) },
    score: value + rng() - (payFoul ? 1.5 : 0),
  });
  const bets = new Set(view.myBet ?? []);
  const seat = view.mySeat as number;

  switch (def.target) {
    case 'fighter':
      return view.fighters.flatMap((f, i) => (f.ejected ? [] : [make({ kind: 'fighter', index: i }, fighterValue(view, def, i, bets.has(i)))]));
    case 'player': {
      const amount = def.effect.kind === 'playerPrize' ? def.effect.amount : 0;
      return view.seats.flatMap((s) => {
        if (!s) return [];
        const mine = s.seat === seat;
        const value = amount > 0 ? (mine ? 2 : -1) : mine ? -2 : 1.5;
        return [make({ kind: 'player', seat: s.seat }, value)];
      });
    }
    case 'judge':
      if (!view.judge) return [];
      if (def.effect.kind === 'swapJudge') return view.deckCounts.judges > 0 ? [make({ kind: 'judge' }, 0.5)] : [];
      return [make({ kind: 'judge' }, 0.8)];
    case 'boardSpell':
      return faceUpSpells(view).flatMap(({ spell, fighter }) => {
        if (spell.faceDown) return [];
        const sdef = getSpell(spell.defId);
        const power = sdef.effect.kind === 'power' ? sdef.effect.amount : 0;
        const helpsMe = fighter !== null && bets.has(fighter) ? power > 0 : fighter !== null ? power < 0 : spell.ownerSeat === seat;
        return helpsMe ? [] : [make({ kind: 'boardSpell', uid: spell.uid }, 1.5)];
      });
    case 'none':
      return [make({ kind: 'none' }, view.myHand.length <= 6 ? 1.2 : 0.3)];
    default:
      return [];
  }
}

/** null = 不可施放；true = 需付違規金；false = 正常施放。 */
function needsFoul(view: GameView, def: SpellDef): boolean | null {
  if (!view.judge || !isBanned(def, getJudge(view.judge.defId))) return false;
  const me = view.seats[view.mySeat as number];
  if (!me || view.round !== TOTAL_ROUNDS || me.foulUsed || me.gold < FOUL_COST) return null;
  return true;
}

function fighterValue(view: GameView, def: SpellDef, index: number, backed: boolean): number {
  const f = view.fighters[index];
  const effect = def.effect;
  if (effect.kind === 'power') {
    const helps = effect.amount > 0;
    const sign = helps === backed ? 1 : -1;
    const overLimit = helps && backed && knownMana(f.spells) + def.mana > (view.judge?.manaLimit ?? Infinity);
    return sign * Math.abs(effect.amount) * 0.5 - (overLimit ? 3 : 0);
  }
  if (effect.kind === 'mana') {
    const pushOver = def.mana > 0;
    return pushOver === backed ? -1 : 1;
  }
  if (effect.kind === 'fighterPrize') return backed ? 1.5 : -1;
  return 0;
}

function knownMana(spells: SpellView[]): number {
  return spells.reduce((sum, s) => sum + ('defId' in s ? getSpell(s.defId).mana : 0), 0);
}

function faceUpSpells(view: GameView): { spell: SpellView & { uid: string; defId: string }; fighter: number | null }[] {
  const out: { spell: SpellView & { uid: string; defId: string }; fighter: number | null }[] = [];
  view.fighters.forEach((f, i) => f.spells.forEach((s) => !s.faceDown && out.push({ spell: s, fighter: i })));
  view.judge?.spells.forEach((s) => !s.faceDown && out.push({ spell: s, fighter: null }));
  view.seats.forEach((p) => p?.zone.forEach((s) => !s.faceDown && out.push({ spell: s, fighter: null })));
  return out;
}

function peekCandidate(view: GameView, rng: Rng): Candidate | null {
  if (view.myHand.length < 3) return null;
  const seat = view.mySeat as number;
  const seen = new Set(view.myPeeks.map((p) => p.fighter));
  const target = (view.myBet ?? []).find(
    (i) => !seen.has(i) && view.fighters[i].spells.some((s) => s.faceDown && s.ownerSeat !== seat),
  );
  if (target === undefined) return null;
  const discard = cheapestCard(view.myHand);
  return { action: { type: 'peek', discardUid: discard.uid, fighter: target }, score: 0.4 + rng() };
}

function cheapestCard(hand: CardInst[]): CardInst {
  return [...hand].sort((a, b) => Math.abs(power(a)) - Math.abs(power(b)))[0];
}

function power(card: CardInst): number {
  const e = getSpell(card.defId).effect;
  return e.kind === 'power' ? e.amount : 0;
}

function chooseRefresh(view: GameView, rng: Rng): GameAction {
  const count = Math.min(view.myHand.length, Math.floor(rng() * 3));
  const discards = [...view.myHand].sort((a, b) => Math.abs(power(a)) - Math.abs(power(b))).slice(0, count);
  return { type: 'refresh', discardUids: discards.map((c) => c.uid) };
}

/** 施法時對應的拖放區，讓其他玩家看到電腦玩家拿起與放下牌。 */
export function dropZoneFor(action: GameAction, view: GameView): string | null {
  if (action.type === 'peek') return `fighter-${action.fighter}`;
  if (action.type !== 'cast') return null;
  const t = action.target;
  switch (t.kind) {
    case 'fighter':
      return `fighter-${t.index}`;
    case 'player':
      return `player-${t.seat}`;
    case 'judge':
      return 'judge';
    case 'boardSpell': {
      const fi = view.fighters.findIndex((f) => f.spells.some((s) => 'uid' in s && s.uid === t.uid));
      if (fi >= 0) return `fighter-${fi}`;
      const pi = view.seats.findIndex((p) => p?.zone.some((s) => 'uid' in s && s.uid === t.uid));
      return pi >= 0 ? `player-${pi}` : 'judge';
    }
    default:
      return 'table';
  }
}
