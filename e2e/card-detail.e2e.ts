import { expect, test, type Locator, type Page } from '@playwright/test';
import { getFighter, getSpell } from '../src/shared/cards';
import { canBet, canCast, createRoom, SHOTS, sit, whoseTurn, type Player } from './helpers';

/** 記錄頁面送出的 WebSocket 訊息。 */
function trackSent(page: Page): string[] {
  const sent: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => typeof f.payload === 'string' && sent.push(f.payload)));
  return sent;
}

const settle = (l: Locator) => l.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));

/** 詳情文字完整顯示：字級、無截斷、整段在對話框可視範圍內（含捲動）。 */
async function expectReadable(page: Page, expected: string): Promise<void> {
  const dialog = page.getByTestId('card-detail');
  const text = dialog.getByTestId('card-detail-text');
  await expect(text).toHaveText(expected);
  const m = await text.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      font: parseFloat(cs.fontSize),
      clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
      overflow: cs.overflow,
      ellipsis: cs.textOverflow,
      clamp: cs.webkitLineClamp,
    };
  });
  expect(m.font).toBeGreaterThanOrEqual(15);
  expect(m.clipped).toBe(false);
  expect(m.ellipsis).not.toBe('ellipsis');
  expect(m.clamp === 'none' || m.clamp === '').toBe(true);
  const vw = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vw.height);
  await text.scrollIntoViewIfNeeded();
  await expect(text).toBeInViewport({ ratio: 1 });
}

async function betAll(players: Player[]): Promise<void> {
  for (let i = 0; i < players.length; i++) {
    const p = await whoseTurn(players, canBet);
    await p.page.getByTestId(`number-${i + 1}`).click();
    await p.page.getByRole('button', { name: '確認下注' }).click();
    await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
  }
}

test('牌面詳情：手機觸控與鍵盤可讀完整能力，關閉後不誤出牌、不影響其他玩家', async ({ browser }) => {
  const hostPage = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const url = await createRoom(hostPage);
  await hostPage.close();

  const aCtx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const aPage = await aCtx.newPage();
  const aSent = trackSent(aPage);
  await aPage.goto(url);
  const a: Player = { ctx: aCtx, page: aPage, name: '詳情甲', seat: -1, frames: [] };

  const bCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const bPage = await bCtx.newPage();
  const bSent = trackSent(bPage);
  await bPage.goto(url);
  const b: Player = { ctx: bCtx, page: bPage, name: '詳情乙', seat: -1, frames: [] };

  await sit(a);
  await sit(b);
  for (const p of [a, b]) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await a.page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(b.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  await betAll([a, b]);
  await expect(b.page.locator('main.table')).toHaveAttribute('data-phase', 'casting');

  // 手機：挑能力文字最長的鬥士，觸控開啟詳情
  const infos = b.page.locator('.fighter-col .card-slot [data-testid="card-info"]');
  const ids = await infos.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.def!));
  const longest = ids.reduce((x, y) => (getFighter(y).ability.length > getFighter(x).ability.length ? y : x));
  const fighterInfo = b.page.locator(`.fighter-col .card-slot [data-testid="card-info"][data-def="${longest}"]`);
  const bSentBefore = bSent.length;
  await fighterInfo.tap();
  const dialog = b.page.getByTestId('card-detail');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: getFighter(longest).name })).toBeVisible();
  await expectReadable(b.page, getFighter(longest).ability || '沒有特殊能力。');
  await settle(dialog);
  await b.page.screenshot({ path: `${SHOTS}/card-detail-mobile.png` });

  // 關閉鈕：對話框消失、未選任何目標、焦點回到詳情鈕
  await dialog.getByRole('button', { name: '關閉' }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(fighterInfo).toBeFocused();

  // 點背景關閉
  await fighterInfo.tap();
  await expect(dialog).toBeVisible();
  await b.page.touchscreen.tap(8, 8);
  await expect(dialog).toHaveCount(0);

  // 手牌詳情：觸控開啟不會選牌、拖曳或出牌
  const caster = await whoseTurn([a, b], canCast);
  const cp = caster.page;
  const handBefore = await cp.getByTestId('hand-card').count();
  // 手機逐張觸控開啟手牌詳情，全部完整可讀
  const handInfos = b.page.locator('.hand [data-testid="card-info"]');
  const handDefs = await handInfos.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.def!));
  const longestSpell = handDefs.reduce((x, y) => (getSpell(y).text.length > getSpell(x).text.length ? y : x));
  for (let i = 0; i < handDefs.length; i++) {
    await handInfos.nth(i).tap();
    await expect(dialog).toBeVisible();
    await expectReadable(b.page, getSpell(handDefs[i]).text);
    if (handDefs[i] === longestSpell) {
      await settle(dialog);
      await b.page.screenshot({ path: `${SHOTS}/card-detail-mobile-spell.png` });
    }
    await dialog.getByRole('button', { name: '關閉' }).tap();
    await expect(dialog).toHaveCount(0);
  }
  await expect(b.page.locator('[data-testid="hand-card"][aria-pressed="true"]')).toHaveCount(0);

  // 輪到行動的玩家開關手牌詳情：不選牌、不出牌
  const casterInfo = cp.locator('.hand [data-testid="card-info"]').first();
  if (caster === b) await casterInfo.tap();
  else await casterInfo.click();
  await expect(cp.getByTestId('card-detail')).toBeVisible();
  await cp.keyboard.press('Escape');
  await expect(cp.getByTestId('card-detail')).toHaveCount(0);
  await expect(cp.locator('[data-testid="hand-card"][aria-pressed="true"]')).toHaveCount(0);
  await expect(cp.getByTestId('confirm-cast')).toHaveCount(0);
  await expect(cp.getByTestId('hand-card')).toHaveCount(handBefore);
  await expect(cp.locator('.drag-ghost')).toHaveCount(0);

  // 桌面鍵盤：Tab 聚焦詳情鈕、Enter 開啟、Escape 關閉、焦點回到原處
  const aSentBefore = aSent.length;
  const aInfo = a.page.locator('.fighter-col .card-slot [data-testid="card-info"]').first();
  await aInfo.focus();
  await a.page.keyboard.press('Enter');
  const aDialog = a.page.getByTestId('card-detail');
  await expect(aDialog).toBeVisible();
  await expect(aDialog.getByRole('button', { name: '關閉' })).toBeFocused();
  await expectReadable(a.page, getFighter((await aInfo.getAttribute('data-def'))!).ability || '沒有特殊能力。');
  await settle(aDialog);
  await a.page.screenshot({ path: `${SHOTS}/card-detail-desktop.png` });
  await a.page.keyboard.press('Escape');
  await expect(aDialog).toHaveCount(0);
  await expect(aInfo).toBeFocused();
  await a.page.keyboard.press(' ');
  await expect(aDialog).toBeVisible();
  await a.page.keyboard.press('Enter');
  await expect(aDialog).toHaveCount(0);

  // 開關詳情不送出任何對局訊息
  expect(aSent.slice(aSentBefore)).toEqual([]);
  expect(bSent.slice(bSentBefore)).toEqual([]);

  // 正常選牌出牌流程不受影響：點手牌仍會進入施法模式，取消後仍可 PASS
  const card = cp.getByTestId('hand-card').first();
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await cp.getByTestId('pass').click();
  await expect(cp.getByTestId('pass')).toHaveCount(0);

  await a.ctx.close();
  await b.ctx.close();
});
