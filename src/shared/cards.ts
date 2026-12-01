// 原創試作牌組。不是 AEG 原版牌表：原版 72 張咒語、10 鬥士、8 裁判的名稱、數值與文字尚未逐張核對，
// 素材使用權也未確認，因此這裡的牌名與數值全為原創，只沿用規則書公開的牌種與機制（賦予／直接／支援／持續／禁咒、
// 亡靈反轉、解除／退場）。張數合計與原版相同（72 / 10 / 8），方便日後整份替換。

export type SpellType = 'enchant' | 'direct' | 'support';

export type SpellEffect =
  | { kind: 'power'; amount: number }
  | { kind: 'mana' }
  | { kind: 'dispelSpell' }
  | { kind: 'draw'; amount: number }
  | { kind: 'swapJudge' }
  | { kind: 'playerPrize'; amount: number }
  | { kind: 'fighterPrize'; amount: number }
  | { kind: 'judgeLimit'; amount: number };

export type TargetKind = 'fighter' | 'player' | 'judge' | 'boardSpell' | 'none';

export interface SpellDef {
  id: string;
  name: string;
  type: SpellType;
  mana: number;
  forbidden: boolean;
  enduring: boolean;
  target: TargetKind;
  effect: SpellEffect;
  text: string;
  count: number;
}

export interface FighterDef {
  id: string;
  name: string;
  power: number;
  prize: number;
  undead: boolean;
  ability: string;
}

export type JudgementKind = 'dispel' | 'eject';
export type BanKind = 'forbidden' | 'support' | 'direct' | 'enchant';

export interface JudgeDef {
  id: string;
  name: string;
  manaLimit: number;
  judgement: JudgementKind;
  bans: BanKind[];
  text: string;
}

const power = (amount: number): SpellEffect => ({ kind: 'power', amount });

export const SPELLS: SpellDef[] = [
  { id: 'spark', name: '火花彈', type: 'direct', mana: 1, forbidden: false, enduring: false, target: 'fighter', effect: power(-2), text: '戰力 -2', count: 6 },
  { id: 'frost', name: '凍結之息', type: 'direct', mana: 3, forbidden: false, enduring: false, target: 'fighter', effect: power(-4), text: '戰力 -4', count: 5 },
  { id: 'cheer', name: '鼓舞', type: 'direct', mana: 1, forbidden: false, enduring: false, target: 'fighter', effect: power(2), text: '戰力 +2', count: 6 },
  { id: 'iron-skin', name: '鐵膚', type: 'direct', mana: 3, forbidden: false, enduring: false, target: 'fighter', effect: power(4), text: '戰力 +4', count: 5 },
  { id: 'starfall', name: '星墜', type: 'direct', mana: 6, forbidden: true, enduring: false, target: 'fighter', effect: power(-9), text: '禁咒。戰力 -9', count: 2 },
  { id: 'vigor', name: '活力藥劑', type: 'enchant', mana: 2, forbidden: false, enduring: false, target: 'fighter', effect: power(3), text: '戰力 +3（覆蓋）', count: 6 },
  { id: 'titan', name: '泰坦之力', type: 'enchant', mana: 4, forbidden: false, enduring: false, target: 'fighter', effect: power(6), text: '戰力 +6（覆蓋）', count: 4 },
  { id: 'hex', name: '衰弱咒', type: 'enchant', mana: 2, forbidden: false, enduring: false, target: 'fighter', effect: power(-3), text: '戰力 -3（覆蓋）', count: 6 },
  { id: 'stone', name: '石化凝視', type: 'enchant', mana: 4, forbidden: false, enduring: false, target: 'fighter', effect: power(-6), text: '戰力 -6（覆蓋）', count: 4 },
  { id: 'colossus', name: '巨像化', type: 'enchant', mana: 6, forbidden: true, enduring: false, target: 'fighter', effect: power(9), text: '禁咒。戰力 +9（覆蓋）', count: 2 },
  { id: 'mana-surge', name: '魔力湧泉', type: 'enchant', mana: 4, forbidden: false, enduring: false, target: 'fighter', effect: { kind: 'mana' }, text: '不改戰力，只增加該鬥士身上的魔力 4（覆蓋）', count: 3 },
  { id: 'mana-veil', name: '魔力帷幕', type: 'enchant', mana: -3, forbidden: false, enduring: false, target: 'fighter', effect: { kind: 'mana' }, text: '不改戰力，該鬥士身上的魔力 -3（覆蓋）', count: 3 },
  { id: 'unweave', name: '拆解術', type: 'support', mana: 0, forbidden: false, enduring: false, target: 'boardSpell', effect: { kind: 'dispelSpell' }, text: '棄置場上一張正面的咒語（鬥士、玩家或裁判區皆可）', count: 4 },
  { id: 'insight', name: '靈感', type: 'support', mana: 0, forbidden: false, enduring: false, target: 'none', effect: { kind: 'draw', amount: 2 }, text: '抽 2 張咒語，手牌上限 8', count: 3 },
  { id: 'gate', name: '換班令', type: 'support', mana: 0, forbidden: true, enduring: false, target: 'judge', effect: { kind: 'swapJudge' }, text: '禁咒。棄置本場裁判與其持續咒語，翻開裁判牌庫頂替換', count: 1 },
  { id: 'fortune', name: '財運祝福', type: 'support', mana: 0, forbidden: false, enduring: true, target: 'player', effect: { kind: 'playerPrize', amount: 2 }, text: '持續／玩家：本場若該玩家獲得賞金，額外 +2', count: 3 },
  { id: 'jinx', name: '厄運印記', type: 'support', mana: 0, forbidden: false, enduring: true, target: 'player', effect: { kind: 'playerPrize', amount: -2 }, text: '持續／玩家：本場該玩家所得賞金 -2（最低 0）', count: 3 },
  { id: 'crowd', name: '群眾狂熱', type: 'support', mana: 1, forbidden: false, enduring: true, target: 'fighter', effect: { kind: 'fighterPrize', amount: 2 }, text: '持續／鬥士：該鬥士本場賞金 +2，魔力 1', count: 2 },
  { id: 'bribe', name: '賄賂', type: 'support', mana: 0, forbidden: false, enduring: true, target: 'judge', effect: { kind: 'judgeLimit', amount: 3 }, text: '持續／裁判：本場魔力上限 +3', count: 2 },
  { id: 'scrutiny', name: '嚴查令', type: 'support', mana: 0, forbidden: false, enduring: true, target: 'judge', effect: { kind: 'judgeLimit', amount: -3 }, text: '持續／裁判：本場魔力上限 -3', count: 2 },
];

export const FIGHTERS: FighterDef[] = [
  { id: 'wyrm', name: '赤鱗飛龍', power: 10, prize: 2, undead: false, ability: '' },
  { id: 'golem', name: '岩心魔像', power: 9, prize: 2, undead: false, ability: '' },
  { id: 'knight', name: '銀甲騎士', power: 8, prize: 3, undead: false, ability: '' },
  { id: 'minotaur', name: '迷宮牛頭', power: 7, prize: 3, undead: false, ability: '' },
  { id: 'wolf', name: '月影狼人', power: 6, prize: 4, undead: false, ability: '' },
  { id: 'lich', name: '白骨術士', power: 5, prize: 5, undead: true, ability: '亡靈：咒語的戰力 + 與 - 反轉' },
  { id: 'archer', name: '林地射手', power: 4, prize: 5, undead: false, ability: '' },
  { id: 'wisp', name: '燈籠幽魂', power: 3, prize: 6, undead: true, ability: '亡靈：咒語的戰力 + 與 - 反轉' },
  { id: 'imp', name: '搗蛋小鬼', power: 2, prize: 7, undead: false, ability: '' },
  { id: 'slime', name: '果凍史萊姆', power: 1, prize: 8, undead: false, ability: '' },
];

export const JUDGES: JudgeDef[] = [
  { id: 'iron', name: '鐵面判官', manaLimit: 8, judgement: 'eject', bans: [], text: '無限制' },
  { id: 'elder', name: '寬容長老', manaLimit: 12, judgement: 'dispel', bans: [], text: '無限制' },
  { id: 'novice', name: '較真學徒', manaLimit: 6, judgement: 'dispel', bans: ['forbidden'], text: '禁止禁咒' },
  { id: 'warden', name: '秩序執行官', manaLimit: 10, judgement: 'eject', bans: ['forbidden'], text: '禁止禁咒' },
  { id: 'nun', name: '靜默修女', manaLimit: 9, judgement: 'dispel', bans: ['support'], text: '禁止支援咒語' },
  { id: 'open', name: '坦率仲裁', manaLimit: 10, judgement: 'dispel', bans: ['enchant'], text: '禁止賦予（覆蓋）咒語' },
  { id: 'boss', name: '賭場老闆', manaLimit: 7, judgement: 'eject', bans: ['direct'], text: '禁止直接咒語' },
  { id: 'fan', name: '看熱鬧的觀眾代表', manaLimit: 14, judgement: 'eject', bans: [], text: '無限制' },
];

export const spellById = new Map(SPELLS.map((s) => [s.id, s]));
export const fighterById = new Map(FIGHTERS.map((f) => [f.id, f]));
export const judgeById = new Map(JUDGES.map((j) => [j.id, j]));

export function getSpell(id: string): SpellDef {
  const s = spellById.get(id);
  if (!s) throw new Error(`unknown spell ${id}`);
  return s;
}
export function getFighter(id: string): FighterDef {
  const f = fighterById.get(id);
  if (!f) throw new Error(`unknown fighter ${id}`);
  return f;
}
export function getJudge(id: string): JudgeDef {
  const j = judgeById.get(id);
  if (!j) throw new Error(`unknown judge ${id}`);
  return j;
}

export function spellDeckIds(): string[] {
  return SPELLS.flatMap((s) => Array.from({ length: s.count }, () => s.id));
}

export function isBanned(spell: SpellDef, judge: JudgeDef): boolean {
  return judge.bans.some((b) => (b === 'forbidden' ? spell.forbidden : b === spell.type));
}

export const BAN_LABEL: Record<BanKind, string> = {
  forbidden: '禁咒',
  support: '支援咒語',
  direct: '直接咒語',
  enchant: '賦予咒語',
};
export const TYPE_LABEL: Record<SpellType, string> = { enchant: '賦予', direct: '直接', support: '支援' };
export const JUDGEMENT_LABEL: Record<JudgementKind, string> = { dispel: '解除', eject: '退場' };
