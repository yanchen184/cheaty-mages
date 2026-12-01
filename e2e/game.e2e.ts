import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const SHOTS = 'docs/images';
const NAMES = ['艾琳', '博爾', '卡司', '黛安'];

interface Player {
  ctx: BrowserContext;
  page: Page;
  name: string;
  seat: number;
  frames: string[];
}

async function openPlayer(browser: Browser, url: string, name: string, viewport?: { width: number; height: number }): Promise<Player> {
  const ctx = await browser.newContext({ viewport: viewport ?? { width: 1440, height: 960 } });
  const page = await ctx.newPage();
  const frames: string[] = [];
  page.on('websocket', (ws) => ws.on('framereceived', (f) => typeof f.payload === 'string' && frames.push(f.payload)));
  await page.goto(url);
  return { ctx, page, name, seat: -1, frames };
}

async function sit(p: Player): Promise<void> {
  await p.page.locator('#nick').fill(p.name);
  await p.page.getByRole('button', { name: '入座' }).click();
  await expect(p.page.getByRole('button', { name: '我準備好了' })).toBeVisible();
}

async function createRoom(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: '建立房間' }).click();
  await page.waitForURL(/\/r\/[A-Za-z0-9]{6}$/);
  return page.url();
}

async function mySeat(page: Page): Promise<number> {
  const id = await page.locator('section.seat:has(.tag.me)').getAttribute('data-testid');
  return Number(id?.replace('seat-', ''));
}

function phaseOf(page: Page): Promise<string | null> {
  return page.locator('main.table').getAttribute('data-phase');
}

/** 找出畫面上顯示「輪到你」的玩家。 */
async function whoseTurn(players: Player[], marker: (p: Page) => Promise<boolean>): Promise<Player> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    for (const p of players) if (await marker(p.page)) return p;
    await players[0].page.waitForTimeout(100);
  }
  throw new Error('沒有任何玩家輪到行動');
}

const canBet = (page: Page) => page.getByText('輪到你下注').isVisible();
const canCast = (page: Page) => page.getByTestId('pass').isVisible();

/** 解析某頁收到的所有 state 訊息。 */
function stateViews(p: Player): Array<Record<string, unknown>> {
  return p.frames
    .map((f) => {
      try {
        return JSON.parse(f) as { t: string; view?: Record<string, unknown> };
      } catch {
        return null;
      }
    })
    .filter((m): m is { t: string; view: Record<string, unknown> } => m?.t === 'state' && !!m.view)
    .map((m) => m.view);
}

/** 自動推進：輪到誰就 PASS／下注／補牌，直到出現排名。 */
async function playToEnd(players: Player[]): Promise<void> {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    if (await players[0].page.getByTestId('ranking').isVisible()) return;
    let acted = false;
    for (const p of players) {
      const page = p.page;
      if (await canBet(page)) {
        await page.getByTestId(`number-${(p.seat % 5) + 1}`).click();
        await page.getByRole('button', { name: '確認下注' }).click();
        await expect(page.getByText('輪到你下注')).toHaveCount(0);
        acted = true;
      } else if (await canCast(page)) {
        await page.getByTestId('pass').click();
        await expect(page.getByTestId('pass')).toHaveCount(0);
        acted = true;
      } else if (await page.getByTestId('confirm-refresh').isVisible()) {
        await page.getByTestId('confirm-refresh').click();
        await expect(page.getByTestId('confirm-refresh')).toHaveCount(0);
        acted = true;
      }
      if (acted) {
        await expect(page.getByTestId('toast')).toHaveCount(0);
        break;
      }
    }
    await players[0].page.waitForTimeout(acted ? 120 : 200);
  }
  throw new Error('對局未在時限內結束');
}

test('四人連線：入座、滿房、保密下注、拖牌提示、斷線重連、跑完整局', async ({ browser }) => {
  const host = await openPlayer(browser, '/', NAMES[0]);
  const url = await createRoom(host.page);
  const players = [host];
  for (const name of NAMES.slice(1)) players.push(await openPlayer(browser, url, name));
  for (const p of players) await sit(p);

  const fifth = await openPlayer(browser, url, '旁觀者');
  await expect(fifth.page.getByTestId('room-full')).toBeVisible();
  await expect(fifth.page.locator('#nick')).toHaveCount(0);

  for (const p of players) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await expect(host.page.getByTestId('lobby-seat-3')).toContainText('已準備');
  await host.page.screenshot({ path: `${SHOTS}/lobby.png` });
  await host.page.getByRole('button', { name: '開始遊戲' }).click();

  for (const p of players) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }
  expect(new Set(players.map((p) => p.seat)).size).toBe(4);

  // 每人自己在下，順時針下一位在左、再下一位在上、最後一位在右。
  for (const p of players) {
    const seatBox = async (offset: number) => (await p.page.getByTestId(`seat-${(p.seat + offset) % 4}`).boundingBox())!;
    await expect(p.page.getByTestId(`seat-${p.seat}`)).toHaveClass(/seat-bottom/);
    await expect(p.page.getByTestId(`seat-${(p.seat + 1) % 4}`)).toHaveClass(/seat-left/);
    await expect(p.page.getByTestId(`seat-${(p.seat + 2) % 4}`)).toHaveClass(/seat-top/);
    await expect(p.page.getByTestId(`seat-${(p.seat + 3) % 4}`)).toHaveClass(/seat-right/);
    const board = (await p.page.locator('.board').boundingBox())!;
    const [me, left, top, right] = await Promise.all([0, 1, 2, 3].map(seatBox));
    expect(left.x + left.width).toBeLessThanOrEqual(board.x);
    expect(right.x).toBeGreaterThanOrEqual(board.x + board.width);
    expect(top.y + top.height).toBeLessThanOrEqual(board.y);
    expect(me.y).toBeGreaterThanOrEqual(board.y + board.height);
  }
  await expect(fifth.page.locator('main.table')).toBeVisible();
  await expect(fifth.page.getByTestId('hand')).toHaveCount(0);

  // 下注：第一位下注者單押、第二位雙押，其餘單押。
  const bets = new Map<number, number[]>();
  for (let k = 0; k < 4; k++) {
    const p = await whoseTurn(players, canBet);
    const picks = k === 1 ? [p.seat % 5, (p.seat + 1) % 5] : [p.seat % 5];
    for (const i of picks) await p.page.getByTestId(`number-${i + 1}`).click();
    await expect(p.page.getByTestId('bet-picks')).toHaveText(picks.map((i) => `#${i + 1}`).join(' '));
    await p.page.getByRole('button', { name: '確認下注' }).click();
    await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
    bets.set(p.seat, picks);
    if (k === 1) {
      const other = players.find((q) => q.seat !== p.seat)!;
      await expect(other.page.getByTestId(`betcount-${p.seat}`)).toHaveText('2 個');
      await expect(p.page.getByTestId('my-bet')).toContainText(picks.map((i) => `#${i + 1}`).join(' '));
      await other.page.screenshot({ path: `${SHOTS}/table-betting.png` });
    }
  }
  for (const p of players) await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'casting');

  // 保密：結算前，每個人收到的 state 只有自己的押注號碼。
  for (const p of players) {
    const views = stateViews(p);
    expect(views.length).toBeGreaterThan(3);
    for (const v of views) {
      if (v.phase === 'refresh' || v.phase === 'finished') continue;
      const seats = JSON.stringify(v.seats);
      expect(seats).not.toMatch(/"bet"\s*:/);
      if (v.myBet !== null && v.myBet !== undefined) expect(v.myBet).toEqual(bets.get(p.seat));
    }
  }

  // 拖牌：施法者拖手牌經過 1 號鬥士，其他人看到「正在拿牌」與區域提示。
  const caster = await whoseTurn(players, canCast);
  const watcher = players.find((q) => q.seat !== caster.seat)!;
  const castable = ['spark', 'cheer', 'vigor', 'hex', 'frost', 'iron-skin'];
  const defs = await caster.page.getByTestId('hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-def')));
  const pick = Math.max(0, defs.findIndex((d) => d !== null && castable.includes(d)));
  const card = caster.page.getByTestId('hand-card').nth(pick);
  const from = (await card.boundingBox())!;
  const to = (await caster.page.getByTestId('fighter-0').boundingBox())!;
  await caster.page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await caster.page.mouse.down();
  await caster.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await expect(watcher.page.getByTestId(`dragging-${caster.seat}`)).toBeVisible();
  await expect(watcher.page.getByTestId('fighter-0')).toHaveClass(/drag-hint/);
  await watcher.page.screenshot({ path: `${SHOTS}/table-drag-hint.png` });
  await caster.page.mouse.up();
  await expect(watcher.page.getByTestId(`dragging-${caster.seat}`)).toHaveCount(0);

  // 放開後進入施放確認，目標已帶入落點的鬥士。
  await expect(caster.page.getByTestId('cast-target')).toBeVisible();
  const def = defs[pick];
  const handBefore = await caster.page.getByTestId('hand-card').count();
  if (await caster.page.getByTestId('confirm-cast').isEnabled()) {
    await caster.page.getByTestId('confirm-cast').click();
    await expect(caster.page.getByTestId('hand-card')).toHaveCount(handBefore - 1);
    await expect(watcher.page.getByTestId(`handcount-${caster.seat}`)).toHaveText(String(handBefore - 1));
  } else {
    test.info().annotations.push({ type: 'note', description: `拖曳的 ${def} 無法施放到 1 號鬥士，改按取消` });
    expect(castable).not.toContain(def);
    await caster.page.keyboard.press('Escape');
    await expect(caster.page.getByTestId('pass')).toBeVisible();
  }
  await caster.page.screenshot({ path: `${SHOTS}/table-casting.png` });

  // 斷線重連：關掉一位玩家的分頁，其他人看到暫停；同瀏覽器重開回到原座位。
  const dropper = players[2];
  const seatBefore = dropper.seat;
  const handCount = await dropper.page.getByTestId('hand-card').count();
  await dropper.page.close();
  await expect(host.page.getByTestId('paused')).toBeVisible();
  await expect(host.page.getByTestId(`seat-${seatBefore}`)).toContainText('離線');
  dropper.page = await dropper.ctx.newPage();
  dropper.frames = [];
  dropper.page.on('websocket', (ws) => ws.on('framereceived', (f) => typeof f.payload === 'string' && dropper.frames.push(f.payload)));
  await dropper.page.goto(url);
  await expect(dropper.page.getByTestId('conn')).toHaveAttribute('data-status', 'open');
  expect(await mySeat(dropper.page)).toBe(seatBefore);
  await expect(dropper.page.getByTestId('hand-card')).toHaveCount(handCount);
  await expect(host.page.getByTestId('paused')).toHaveCount(0);

  // 重新整理也保留座位。
  await players[1].page.reload();
  await expect(players[1].page.getByTestId('conn')).toHaveAttribute('data-status', 'open');
  expect(await mySeat(players[1].page)).toBe(players[1].seat);

  await playToEnd(players);
  for (const p of players) {
    await expect(p.page.getByTestId('ranking')).toBeVisible();
    await expect(p.page.getByTestId('ranking').locator('li')).toHaveCount(4);
    expect(await phaseOf(p.page)).toBe('finished');
  }
  await expect(host.page.getByTestId('round-result')).toBeVisible();
  await host.page.screenshot({ path: `${SHOTS}/ranking.png` });

  for (const p of [...players, fifth]) await p.ctx.close();
});

test('手機寬度：長暱稱、二人局牌桌不破版', async ({ browser }) => {
  const mobile = { width: 390, height: 844 };
  const a = await openPlayer(browser, '/', 'ABCDEFGHIJKLMNOPQRST', mobile);
  const url = await createRoom(a.page);
  const b = await openPlayer(browser, url, '長暱稱測試玩家一二三四五六七八九十', mobile);
  await sit(a);
  await sit(b);
  await expect(b.page.getByTestId('lobby-seat-1')).toContainText('長暱稱測試玩家一二三四五六七八九十'.slice(0, 20));
  await expect(a.page.getByText('二人實驗模式')).toBeVisible();
  for (const p of [a, b]) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await a.page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(a.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');

  for (const p of [a, b]) {
    const overflow = await p.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
  await a.page.screenshot({ path: `${SHOTS}/mobile-table.png`, fullPage: true });
  await a.ctx.close();
  await b.ctx.close();
});
