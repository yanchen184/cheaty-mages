import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chooseBotAction } from '../src/shared/bot';
import { FIGHTERS, JUDGES, SPELLS } from '../src/shared/cards';
import { addBot, applyAction, createGame, joinSeat, setReady, startGame } from '../src/shared/engine';
import { mulberry32 } from '../src/shared/rng';
import { FIGHTER_SLOTS, HAND_LIMIT, type GameState } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { ok } from './helpers';

/**
 * 規則矩陣：規格 §4（AEG 英文規則書）每一條規則對到至少一支測試，或列為偏差並寫明依據。
 * 測試標題以子字串比對，改名或刪除測試會讓這裡失敗。
 */
interface Covered {
  id: string;
  source: string;
  rule: string;
  tests: [file: string, title: string][];
  deviation?: string;
}

const MATRIX: Covered[] = [
  { id: 'R01', source: '§4.1、p7', rule: '2–4 人，每人起始 8 張咒語、2 金幣', tests: [['rulebook', '人：每人起始 8 張、2 金幣'], ['rulebook', '只支援 2–4 人']], deviation: 'D1' },
  { id: 'R02', source: '§4.1', rule: '每場五位鬥士與一位裁判', tests: [['rule-matrix', '[L1-3]']] },
  { id: 'R03', source: '§4.2', rule: '從起始玩家順時針下注，全員下注完才施法', tests: [['engine', 'goes clockwise from the start seat'], ['rulebook', '座位不連號時']] },
  { id: 'R04', source: '§4.2', rule: '押 1–3 個不同號碼，非法押注被拒', tests: [['engine', 'rejects invalid bets']] },
  { id: 'R05', source: '§4.2', rule: '單押 ×2、雙押 ×1、三押一半向上取整', tests: [['engine', 'pays single ×2, double ×1, triple half rounded up']] },
  { id: 'R06', source: '§4.2、§5', rule: '公開押注數量，不公開押注號碼', tests: [['engine', 'shows bet counts but never other players bet numbers'], ['rule-matrix', '[L1-4]']] },
  { id: 'R07', source: '§4.3', rule: '非當前玩家、非法目標與被禁牌遭拒', tests: [['engine', 'rejects non-current players, unknown cards, illegal targets and banned spells']], deviation: 'D6' },
  { id: 'R08', source: '§4.3', rule: 'PASS 後本場不再行動，全員 PASS 進結算', tests: [['engine', 'PASS ends a player actions for the round'], ['engine', 'settles a round where everyone passes']] },
  { id: 'R09', source: '§4.3、p12', rule: '棄一張手牌窺視一位鬥士的覆蓋牌，只有窺視者看得到，算一次行動', tests: [['engine', 'peek reveals one fighter face-down cards only to the peeker'], ['rulebook', 'p12 Detect Magic']] },
  { id: 'R10', source: '§4.3', rule: '第三場可付 2 金幣使用一張被禁的咒語', tests: [['engine', 'third round allows one paid banned spell per player']], deviation: 'D5' },
  { id: 'R11', source: '§4.3', rule: '持續支援咒語留在鬥士、玩家或裁判區；玩家區只影響該玩家得獎', tests: [['engine', 'player-targeted enduring spells sit in that player zone'], ['rulebook', 'p16 Discarding Enduring Spells']] },
  { id: 'R12', source: '§4.3、p18', rule: '一次性支援咒語立即生效後棄置；拆解只能棄置場上正面咒語', tests: [['engine', 'a removed support spell goes to the discard pile'], ['rulebook', 'p18 Dispel Magic']] },
  { id: 'R13', source: '§4.4', rule: '魔力等於上限不觸發、超過才觸發', tests: [['engine', 'mana equal to the limit does not trigger; exceeding ejects']] },
  { id: 'R14', source: '§4.4、p13', rule: '解除：棄置該鬥士咒語（含持續咒語），鬥士留場', tests: [['engine', 'dispel judge discards the fighter spells'], ['rulebook', 'p13 解除']] },
  { id: 'R15', source: '§4.4', rule: '最終戰力最高者勝，平手比基礎戰力；亡靈反轉咒語正負', tests: [['engine', 'equal final power is won by the higher base power; undead reverses spells'], ['engine', 'breaks an exact power tie by base power']] },
  { id: 'R16', source: '§4.4、p16', rule: '全員退場：本場 0 分、不計場次（第 3 場也重打）', tests: [['engine', 'all fighters ejected does not count as a round by default'], ['engine', 'default rule: all-ejected rounds replay the same round number']], deviation: 'D7' },
  { id: 'R17', source: '§4.4、p14', rule: '前兩場後先棄牌再抽至多 4 張、上限 8；第三場不補', tests: [['rulebook', '人：場間補牌抽 4 張、手牌上限 8'], ['engine', 'discards then draws up to 4 without exceeding 8']] },
  { id: 'R18', source: '§4.4、p15', rule: '裁判用過本局不再使用', tests: [['engine', 'judges are not reused within a game'], ['rulebook', '八位裁判的正常三場不會用完牌庫']], deviation: 'D4' },
  { id: 'R19', source: '§4.4', rule: '咒語牌庫抽完時的處理', tests: [['engine', '咒語牌庫抽完時補牌抽 0 張']], deviation: 'D3' },
  { id: 'R20', source: '§4.4', rule: '三場後金幣多者勝，再比剩餘手牌，仍同則並列', tests: [['engine', 'ranks by gold, then remaining hand size, otherwise a shared rank']] },
  { id: 'R21', source: '§4.4', rule: '手牌任何時候最多 8 張；牌不會憑空出現或消失', tests: [['rule-matrix', '[L1-1]'], ['rule-matrix', '[L1-2]']] },
  { id: 'R22', source: '§4.5', rule: '2 人局標示二人實驗模式', tests: [['rulebook', '2 人局在開局紀錄標示二人實驗模式']], deviation: 'D1' },
  { id: 'R23', source: 'cards.ts', rule: '鬥士特殊能力（亡靈以外）', tests: [['engine', 'undead reverses spells']], deviation: 'D2' },
];

/** 與規則書不同或規則書沒寫、由本站決定的地方。 */
const DEVIATIONS: Record<string, string> = {
  D1: '規則書 3–6 人（p7、p14）。本站 2–4 人：2 人局沿用 3–4 人參數並標示實驗模式；5–6 人的 6／5 張起手與補 3 張未實作。',
  D2: '牌表為原創試作，不是 AEG 原版（src/shared/cards.ts 檔頭）。鬥士只實作亡靈反轉，原版各鬥士的特殊能力未實作。',
  D3: '規則書沒寫咒語牌庫抽完怎麼辦。現況：補牌抽 0 張、棄牌不洗回。待尊上決定。',
  D4: '規則書 p15 只寫用過的裁判本局不再使用，沒寫 8 位用完時怎麼辦。尊上決定：用過的裁判洗牌後再抽，剛下場的不連莊。',
  D5: '第三場全員退場重打時，違規次數（foulUsed）重置，可再付 2 金幣一次。規則書未定，待尊上決定。',
  D6: '實體規則對已打出的非法牌予以棄置；線上版在確認前阻止並說明原因（介面改編）。',
  D7: '與規則書 p16「overall round count doesn’t increase」一致；「normally」包含哪些步驟規則書未逐項說明，本站照常補牌並換新鬥士與裁判。',
};

const sources = new Map<string, string>();
function testSource(name: string): string {
  if (!sources.has(name)) sources.set(name, readFileSync(new URL(`./${name}.test.ts`, import.meta.url), 'utf8'));
  return sources.get(name)!;
}

describe('規則矩陣（規格 §4 → 測試）', () => {
  it.each(MATRIX.map((r) => [r.id, r] as const))('%s 對應的測試都存在', (_id, row) => {
    for (const [file, title] of row.tests) expect(testSource(file), `${row.id}：${file}.test.ts 找不到「${title}」`).toContain(title);
  });

  it('每條偏差都寫明依據，且至少被一條規則引用', () => {
    const used = new Set(MATRIX.flatMap((r) => (r.deviation ? [r.deviation] : [])));
    expect([...used].sort()).toEqual(Object.keys(DEVIATIONS).sort());
    for (const text of Object.values(DEVIATIONS)) expect(text.length).toBeGreaterThan(20);
  });
});

// L1 不變量：用 bot 自對打走過每個狀態，每一步都檢查。
const SPELL_TOTAL = SPELLS.reduce((a, s) => a + s.count, 0);

function allSpellUids(s: GameState): string[] {
  return [
    ...s.spellDeck,
    ...s.discard,
    ...s.seats.flatMap((p) => (p ? [...p.hand, ...p.zone] : [])),
    ...s.fighters.flatMap((f) => f.spells),
    ...(s.judge?.spells ?? []),
  ].map((c) => c.uid);
}

function* botGameStates(players: number, seed: number): Generator<GameState> {
  const rng = mulberry32(seed);
  let s = createGame();
  s = ok(joinSeat(s, 'Host'));
  for (let i = 1; i < players; i++) s = ok(addBot(s, 0));
  s = ok(startGame(ok(setReady(s, 0, true)), 0, rng));
  yield s;
  for (let step = 0; s.phase !== 'finished'; step++) {
    if (step > 2000) throw new Error(`seed ${seed} 未結束`);
    const seat = s.phase === 'refresh' ? s.seats.find((p) => p && !p.refreshed)!.seat : s.turnSeat;
    const action = chooseBotAction(viewFor(s, seat), rng);
    if (!action) throw new Error(`seed ${seed} 座位 ${seat} 無行動`);
    s = ok(applyAction(s, seat, action, rng));
    yield s;
  }
}

const GAMES = [2, 3, 4].flatMap((n) => Array.from({ length: 30 }, (_, i) => [n, 900 + n * 100 + i] as const));

describe('L1 不變量（2／3／4 人各 30 局 bot 自對打，每一步檢查）', () => {
  it('[L1-1] 72 張咒語守恆、uid 不重複；鬥士 10 張、裁判 8 張守恆', () => {
    expect(SPELL_TOTAL).toBe(72);
    for (const [n, seed] of GAMES) {
      for (const s of botGameStates(n, seed)) {
        const uids = allSpellUids(s);
        expect(uids).toHaveLength(SPELL_TOTAL);
        expect(new Set(uids).size).toBe(SPELL_TOTAL);
        expect(s.fighters.length + s.fighterDeck.length).toBe(FIGHTERS.length);
        expect((s.judge ? 1 : 0) + s.judgeDeck.length + s.usedJudges.length).toBe(JUDGES.length);
      }
    }
  });

  it('[L1-2] 手牌 ≤ 8、金幣 ≥ 0', () => {
    for (const [n, seed] of GAMES) {
      for (const s of botGameStates(n, seed)) {
        for (const p of s.seats) {
          if (!p) continue;
          expect(p.hand.length).toBeLessThanOrEqual(HAND_LIMIT);
          expect(p.gold).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('[L1-3] 對局中每場都有 5 位不重複的鬥士與 1 位裁判', () => {
    for (const [n, seed] of GAMES) {
      for (const s of botGameStates(n, seed)) {
        if (s.phase !== 'betting' && s.phase !== 'casting') continue;
        expect(s.fighters).toHaveLength(FIGHTER_SLOTS);
        expect(new Set(s.fighters.map((f) => f.defId)).size).toBe(FIGHTER_SLOTS);
        expect(s.judge).not.toBeNull();
      }
    }
  });

  it('[L1-4] 每個座位的視角：看得到他人押注數量，看不到他人手牌、押注號碼與他人覆蓋牌面', () => {
    let hiddenChecked = 0;
    for (const [n, seed] of GAMES.filter(([, seed]) => seed % 3 === 0)) {
      for (const s of botGameStates(n, seed)) {
        if (s.phase !== 'casting') continue;
        for (const me of s.seats) {
          if (!me) continue;
          const view = viewFor(s, me.seat);
          const json = JSON.stringify(view);
          expect(view.myBet).toEqual(me.bet);
          for (const other of s.seats) {
            if (!other || other.seat === me.seat) continue;
            expect(view.seats[other.seat]!.betCount).toBe(other.bet?.length ?? null);
            expect(Object.keys(view.seats[other.seat]!)).not.toContain('bet');
            for (const card of other.hand) expect(json).not.toContain(`"uid":"${card.uid}"`);
          }
          const hidden = s.fighters.flatMap((f) => f.spells.filter((sp) => sp.faceDown && sp.ownerSeat !== me.seat));
          const peeked = new Set(me.peeks.flatMap((p) => s.fighters[p.fighter].spells.map((sp) => sp.uid)));
          for (const sp of hidden) {
            if (peeked.has(sp.uid)) continue;
            expect(json).not.toContain(`"uid":"${sp.uid}"`);
            hiddenChecked += 1;
          }
        }
      }
    }
    expect(hiddenChecked).toBeGreaterThan(100);
  });

  it('[L1-5] 決定性：同一種子重打，每一步狀態完全相同', () => {
    for (const [n, seed] of GAMES.slice(0, 10).concat(GAMES.slice(30, 40), GAMES.slice(60, 70))) {
      const a = [...botGameStates(n, seed)];
      const b = [...botGameStates(n, seed)];
      expect(b).toEqual(a);
    }
  });
});
