import { expect, test, type Page } from '@playwright/test';
import type { ServerMessage } from '../src/shared/protocol';
import type { GameState } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { act, betAll, newGame, setHand } from '../tests/helpers';
import { coveredBy, expectMobileFirstView, SHOTS } from './helpers';

/** 手機玩家坐 3 號座位；三位對手是 0–2 號。 */
const ME = 3;
const MY_HAND = ['cheer', 'fortune', 'jinx', 'spark', 'vigor', 'titan', 'insight', 'unweave'];

type Cast = [seat: number, defId: string, target: { kind: 'player'; seat: number } | { kind: 'fighter'; index: number } | { kind: 'judge' }];

/** 依序施法；每張牌先放進施法者手牌第一格再打出。 */
function castAll(s: GameState, casts: Cast[]): GameState {
  let cur = s;
  for (const [seat, defId, target] of casts) {
    expect(cur.turnSeat, `輪到 ${seat} 號施放 ${defId}`).toBe(seat);
    cur = setHand(cur, seat, [defId, ...cur.seats[seat]!.hand.slice(1).map((c) => c.defId)]);
    cur = act(cur, seat, { type: 'cast', cardUid: `s${seat}-0`, target });
  }
  return setHand(cur, ME, MY_HAND);
}

const player = (seat: number) => ({ kind: 'player', seat }) as const;
const fighter = (index: number) => ({ kind: 'fighter', index }) as const;

/** 下注輪到手機：前三位已下注。 */
function bettingState(): GameState {
  let s = setHand(newGame(4), ME, MY_HAND);
  for (const seat of [0, 1, 2]) s = act(s, seat, { type: 'bet', fighters: [seat] });
  expect(s.turnSeat).toBe(ME);
  return s;
}

/** 施法輪到手機，只有一位對手身上有一張持續咒語。 */
function oneSpellState(): GameState {
  return castAll(betAll(newGame(4), {}), [
    [0, 'fortune', player(1)],
    [1, 'cheer', fighter(0)],
    [2, 'cheer', fighter(1)],
  ]);
}

/** 施法輪到手機：三位對手各有 2–3 張持續咒語，手機自己 2 張，裁判與 1 號鬥士也有咒語；0 號玩家名字很長。 */
function manySpellsState(): GameState {
  const s = castAll(betAll(newGame(4), {}), [
    [0, 'fortune', player(1)],
    [1, 'jinx', player(0)],
    [2, 'fortune', player(2)],
    [ME, 'crowd', fighter(0)],
    [0, 'jinx', player(2)],
    [1, 'fortune', player(ME)],
    [2, 'jinx', player(1)],
    [ME, 'bribe', { kind: 'judge' }],
    [0, 'fortune', player(0)],
    [1, 'jinx', player(ME)],
    [2, 'fortune', player(1)],
  ]);
  const named = structuredClone(s);
  named.seats[0]!.name = '超級長的玩家名字測試用';
  return named;
}

/** 以 WebSocket 攔截餵入固定的對局狀態，不連真實伺服器。 */
async function openWithState(page: Page, state: GameState): Promise<void> {
  const send = (msg: ServerMessage) => JSON.stringify(msg);
  await page.routeWebSocket(/\/ws\//, (ws) => {
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { t: string };
      if (msg.t !== 'hello') return;
      ws.send(send({ t: 'welcome', seat: ME, token: null }));
      ws.send(send({ t: 'state', view: viewFor(state, ME) }));
    });
  });
  await page.goto('/r/FVTEST');
  await expect(page.locator('main.table')).toHaveAttribute('data-phase', state.phase);
  await page.getByTestId('hand').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
}

/** 每位玩家的咒語區張數與狀態一致，且每張都看得到；對手有兩張以上時座位角落顯示總張數。 */
async function expectZonesShown(page: Page, state: GameState): Promise<void> {
  for (const seat of [0, 1, 2, ME]) {
    const placed = page.getByTestId(`seat-${seat}`).locator('.seat-zone .card.placed');
    await expect(placed, `${seat} 號咒語區張數`).toHaveCount(state.seats[seat]!.zone.length);
    for (let i = 0; i < state.seats[seat]!.zone.length; i++) {
      await expect(placed.nth(i)).toBeVisible();
    }
    if (seat === ME) continue;
    const count = page.getByTestId(`zonecount-${seat}`);
    if (state.seats[seat]!.zone.length > 1) await expect(count).toHaveText(`咒語 ${state.seats[seat]!.zone.length}`);
    else await expect(count).toHaveCount(0);
  }
}

const CASES = [
  { tag: 'betting', title: '下注輪到手機', build: bettingState },
  { tag: 'one-spell', title: '施法輪到手機，一位對手有一張持續咒語', build: oneSpellState },
  { tag: 'many-spells', title: '施法輪到手機，每位玩家都有多張持續咒語', build: manySpellsState },
] as const;

test.describe('手機第一屏：鬥士列在底部托盤上方', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const c of CASES) {
    test(c.title, async ({ page }) => {
      const state = c.build();
      await openWithState(page, state);
      await expectZonesShown(page, state);
      const note = await expectMobileFirstView(page, c.title);
      test.info().annotations.push({ type: 'first-view', description: note });
      await page.screenshot({ path: `${SHOTS}/first-view-${c.tag}-390.png` });
    });
  }

  test('施法選好手牌、行動面板展開時，每位玩家都有多張持續咒語', async ({ page }) => {
    const state = manySpellsState();
    await openWithState(page, state);
    await page.getByTestId('hand-card').first().tap();
    await expect(page.getByTestId('cast-target')).toBeVisible();
    const note = await expectMobileFirstView(page, '選牌後');
    test.info().annotations.push({ type: 'first-view', description: note });
    await page.screenshot({ path: `${SHOTS}/first-view-selected-390.png` });
    // 目標仍點得到：點 1 號鬥士的魔力列選為目標。
    const target = page.getByTestId('fighter-0').locator('.mana-line');
    expect(await coveredBy(target)).toBeNull();
    await target.tap();
    await expect(page.getByTestId('cast-target')).toHaveText('1 號鬥士');
  });
});
