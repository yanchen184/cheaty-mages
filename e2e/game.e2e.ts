import { expect, test } from '@playwright/test';
import { canBet, canCast, createRoom, mySeat, NAMES, openPlayer, phaseOf, playToEnd, SHOTS, sit, stateViews, whoseTurn, castableOn, reopen } from './helpers';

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
    // 自己的手牌在牌桌下緣，座位牌在右側對手下方。
    const hand = (await p.page.getByTestId('hand').boundingBox())!;
    expect(hand.y).toBeGreaterThanOrEqual(board.y + board.height);
    expect(me.y).toBeGreaterThanOrEqual(right.y + right.height);
    expect(me.y + me.height).toBeGreaterThan(board.y + board.height / 2);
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
  const defs = await caster.page.getByTestId('hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-def')));
  const pick = Math.max(0, defs.findIndex((d) => d !== null && castableOn(caster, d, 'fighter')));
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
    expect(def !== null && castableOn(caster, def, 'fighter')).toBe(false);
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
  await reopen(dropper, url);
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
  await expect(a.page.getByTestId('two-player-note')).toContainText('原版規則書為 3–6 人');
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

test('連線建立後伺服器沒送狀態：逾時後自動重連並進入大廳', async ({ browser }) => {
  const host = await openPlayer(browser, '/', NAMES[0]);
  const url = await createRoom(host.page);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let silenced = 0;
  await page.routeWebSocket(/\/ws\//, (ws) => {
    if (silenced === 0) {
      silenced += 1;
      return;
    }
    ws.connectToServer();
  });
  await page.goto(url);
  await expect(page.locator('#nick')).toBeVisible({ timeout: 20_000 });
  expect(silenced).toBe(1);
  await expect(page.getByTestId('conn')).toHaveAttribute('data-status', 'open');
  await ctx.close();
  await host.ctx.close();
});
