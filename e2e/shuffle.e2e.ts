import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { applyAction } from '../src/shared/engine';
import type { ServerMessage } from '../src/shared/protocol';
import { mulberry32 } from '../src/shared/rng';
import type { GameAction, GameState } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { act, betAll, newGame, passAll } from '../tests/helpers';
import { createRoom, openPlayer, sit, SHOTS } from './helpers';

const ME = 1;
const CODE = 'SHFTST';
const LABEL = '洗牌：鬥士牌庫 10 張、裁判牌庫 1 張';

/** 兩人局、裁判只有 iron 與 elder：第 2 場補牌階段，0 號已補牌、輪到手機補牌；手機金幣最多，第 3 場由手機先下注。 */
function refreshState(): GameState {
  let s = newGame(2, { judges: ['iron', 'elder'] });
  s = passAll(betAll(s, {}));
  for (const seat of [0, ME]) s = act(s, seat, { type: 'refresh', discardUids: [] });
  s = passAll(betAll(s, {}));
  expect(s.phase).toBe('refresh');
  expect(s.judgeDeck).toEqual([]);
  s = act(s, 0, { type: 'refresh', discardUids: [] });
  const draft = structuredClone(s);
  draft.seats[ME]!.gold = 99;
  return draft;
}

interface MockServer {
  state: () => GameState;
  setState: (s: GameState) => void;
  socket: () => WebSocketRoute | null;
  connections: () => number;
}

/** 以 WebSocket 攔截扮演伺服器：收到動作就用真的引擎（固定種子）算下一個狀態。 */
async function mockServer(page: Page, initial: GameState): Promise<MockServer> {
  let state = initial;
  let current: WebSocketRoute | null = null;
  let opened = 0;
  const rng = mulberry32(7);
  const send = (ws: WebSocketRoute, msg: ServerMessage) => ws.send(JSON.stringify(msg));
  await page.route(`**/api/rooms/${CODE}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.routeWebSocket(/\/ws\//, (ws) => {
    current = ws;
    opened += 1;
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { t: string; reqId?: string; action?: GameAction };
      if (msg.t === 'hello') {
        send(ws, { t: 'welcome', seat: ME, token: null });
        send(ws, { t: 'state', view: viewFor(state, ME) });
        return;
      }
      if (msg.t !== 'act' || !msg.reqId || !msg.action) return;
      const r = applyAction(state, ME, msg.action, rng);
      if (r.ok) state = r.state;
      send(ws, { t: 'ack', reqId: msg.reqId, ok: r.ok, ...(r.ok ? {} : { error: r.error }) } as ServerMessage);
      if (r.ok) send(ws, { t: 'state', view: viewFor(state, ME) });
    });
  });
  return {
    state: () => state,
    setState: (s) => {
      state = s;
    },
    socket: () => current,
    connections: () => opened,
  };
}

async function openRefresh(page: Page): Promise<MockServer> {
  const server = await mockServer(page, refreshState());
  await page.goto(`/r/${CODE}`);
  await expect(page.locator('main.table')).toHaveAttribute('data-phase', 'refresh');
  await page.getByTestId('result-close').click();
  await expect(page.getByTestId('confirm-refresh')).toBeVisible();
  return server;
}

const fx = (page: Page) => page.getByTestId('shuffle-fx');

for (const v of [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, shot: 'shuffle-desktop.png' },
  { name: 'mobile', viewport: { width: 390, height: 844 }, shot: 'shuffle-mobile-390.png' },
]) {
  test(`裁判牌庫用完時播放洗牌動畫，不擋下注（${v.name}）`, async ({ page }) => {
    await page.setViewportSize(v.viewport);
    const server = await openRefresh(page);
    await expect(fx(page), '載入時不重播舊的洗牌').toHaveCount(0);

    await page.getByTestId('confirm-refresh').click();
    await expect(fx(page)).toBeVisible();
    await expect(fx(page)).toHaveText(LABEL);
    await expect(fx(page)).toHaveAttribute('data-decks', 'fighter judge');
    await expect(fx(page)).toHaveCSS('pointer-events', 'none');
    expect(await fx(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
    await page.screenshot({ path: `${SHOTS}/${v.shot}` });

    const bar = (await page.locator('header.topbar').boundingBox())!;
    const shown = (await fx(page).boundingBox())!;
    expect(shown.y, '洗牌提示在頂欄下方').toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(shown.x).toBeGreaterThanOrEqual(0);
    expect(shown.x + shown.width, '洗牌提示不超出視窗').toBeLessThanOrEqual(v.viewport.width);
    expect(shown.y + shown.height).toBeLessThanOrEqual(v.viewport.height);

    if (v.name === 'mobile') {
      for (let n = 1; n <= 5; n++) {
        const number = (await page.getByTestId(`number-${n}`).boundingBox())!;
        const overlaps = shown.x < number.x + number.width && shown.x + shown.width > number.x &&
          shown.y < number.y + number.height && shown.y + shown.height > number.y;
        expect(overlaps, `洗牌提示不得遮住 ${n} 號卡`).toBe(false);
      }
    }

    const box = (await fx(page).boundingBox())!;
    const hit = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return { found: el !== null, insideFx: el?.closest('[data-testid="shuffle-fx"]') != null, desc: el ? `${el.tagName}.${el.className}` : '' };
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(hit.found, `洗牌提示中央有底下的元素：${hit.desc}`).toBe(true);
    expect(hit.insideFx, `洗牌提示不攔截點擊：${hit.desc}`).toBe(false);

    await page.getByTestId('number-2').click();
    await expect(fx(page), '下注時動畫還在播').toBeVisible();
    await expect(page.getByTestId('bet-picks')).toHaveText('#2');

    await expect(fx(page)).toHaveCount(0, { timeout: 2500 });
    expect(server.state().log.some((l) => l.text.includes('裁判牌庫用完'))).toBe(true);

    const shuffle = server.state().lastShuffle!;
    const sent = viewFor(server.state(), ME).lastShuffle!;
    expect(Object.keys(sent).sort()).toEqual(['decks', 'seq', 'version']);
    for (const d of sent.decks) expect(Object.keys(d).sort()).toEqual(['count', 'deck']);
    expect(sent).toEqual(shuffle);
  });
}

test('減少動態：洗牌改成靜態提示，同樣自動消失', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openRefresh(page);
  await page.getByTestId('confirm-refresh').click();
  await expect(fx(page)).toHaveText(LABEL);
  expect(await fx(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(fx(page)).toHaveCount(0, { timeout: 2500 });
});

test('重連與重新載入不重播已看過的洗牌；斷線期間的新洗牌重連後播一次', async ({ page }) => {
  const server = await openRefresh(page);
  await page.getByTestId('confirm-refresh').click();
  await expect(fx(page)).toBeVisible();
  await expect(fx(page)).toHaveCount(0, { timeout: 2500 });

  await server.socket()!.close();
  await expect.poll(server.connections).toBe(2);
  await expect(page.getByTestId('bet-picks')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(fx(page), '重連拿到同一份狀態不重播').toHaveCount(0);

  await page.reload();
  await expect(page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  await page.waitForTimeout(500);
  await expect(fx(page), '重新載入不重播').toHaveCount(0);

  const s = server.state();
  const prev = s.lastShuffle!;
  server.setState({
    ...s,
    version: s.version + 1,
    lastShuffle: { seq: prev.seq + 1, version: s.version + 1, decks: [{ deck: 'judge', count: 1 }] },
  });
  await server.socket()!.close();
  await expect(fx(page)).toHaveText('洗牌：裁判牌庫 1 張');
  await expect(fx(page)).toHaveAttribute('data-seq', String(prev.seq + 1));
  await expect(fx(page)).toHaveCount(0, { timeout: 2500 });
});

test('真伺服器開局時三副牌一起洗', async ({ browser }) => {
  const host = await openPlayer(browser, '/', '艾琳');
  const url = await createRoom(host.page);
  await sit(host);
  await host.page.getByTestId('add-bot').click();
  await host.page.getByRole('button', { name: '我準備好了' }).click();
  await host.page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(fx(host.page)).toHaveAttribute('data-decks', 'spell fighter judge');
  await expect(fx(host.page)).toContainText('咒語牌庫');
  expect(url).toMatch(/\/r\//);
  await host.ctx.close();
});
