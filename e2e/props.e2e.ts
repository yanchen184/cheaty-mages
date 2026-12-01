import { expect, test, type Locator, type Page } from '@playwright/test';
import { createRoom, openPlayer, SHOTS, sit, type Player } from './helpers';

async function countBeeps(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __beeps: number };
    w.__beeps = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args: Parameters<typeof start>) {
      w.__beeps += 1;
      return start.apply(this, args);
    };
  });
}

const settle = (l: Locator) => l.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));

const beeps = (page: Page) => page.evaluate(() => (window as unknown as { __beeps: number }).__beeps);

/** 記錄頁面送出的 WebSocket 訊息。 */
function trackSent(page: Page): string[] {
  const sent: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => typeof f.payload === 'string' && sent.push(f.payload)));
  return sent;
}

test('桌邊擺設：鍵盤與觸控可操作、有聲光回饋、不送任何對局訊息、不影響其他玩家', async ({ browser }) => {
  const hostPage = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const url = await createRoom(hostPage);
  await hostPage.close();

  const aCtx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const aPage = await aCtx.newPage();
  await countBeeps(aPage);
  const aSent = trackSent(aPage);
  await aPage.goto(url);
  const a: Player = { ctx: aCtx, page: aPage, name: '桌邊甲', seat: -1, frames: [] };
  const b = await openPlayer(browser, url, '桌邊乙', { width: 390, height: 844 }, { hasTouch: true });
  await sit(a);
  await sit(b);
  for (const p of [a, b]) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await a.page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(a.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  await expect(b.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');

  // 插畫全部載入成功
  const broken = await a.page.evaluate(async () => {
    const urls = new Set<string>();
    for (const el of document.querySelectorAll<HTMLElement>('.card-art, .card.back')) {
      const m = getComputedStyle(el).backgroundImage.match(/url\("?(.*?)"?\)/);
      if (m) urls.add(m[1]);
    }
    for (const img of document.querySelectorAll<HTMLImageElement>('.judge-art, .prop img, img.decor, img.avatar')) urls.add(img.src);
    const bad: string[] = [];
    await Promise.all(
      [...urls].map(
        (u) =>
          new Promise<void>((done) => {
            const i = new Image();
            i.onload = () => (i.naturalWidth > 0 ? done() : (bad.push(u), done()));
            i.onerror = () => (bad.push(u), done());
            i.src = u;
          }),
      ),
    );
    return { count: urls.size, bad };
  });
  expect(broken.bad).toEqual([]);
  expect(broken.count).toBeGreaterThanOrEqual(5 + 1 + 3 + 5);

  // 五張號碼卡與鬥士卡等尺寸，維持 88:124 比例
  const sizes = await a.page.locator('.card.number, .card.fighter').evaluateAll((els) => els.map((e) => `${e.clientWidth}x${e.clientHeight}`));
  expect(new Set(sizes).size).toBe(1);
  // 戰場有透視傾斜，量版面尺寸而非外接框。
  const fighter = await a.page
    .locator('.card.fighter')
    .first()
    .evaluate((el: HTMLElement) => ({ width: el.offsetWidth, height: el.offsetHeight }));
  expect(fighter.height / fighter.width).toBeCloseTo(124 / 88, 1);

  const sentBefore = aSent.length;
  const lamp = a.page.getByTestId('prop-lamp');
  const crystal = a.page.getByTestId('prop-crystal');
  const book = a.page.getByTestId('prop-book');
  const beepsBefore = await beeps(a.page);

  // 鍵盤
  await lamp.focus();
  await a.page.keyboard.press('Enter');
  await expect(lamp).toHaveAttribute('aria-pressed', 'true');
  await expect(lamp).toHaveAccessibleName('熄滅油燈');
  expect(await a.page.locator('.board').evaluate((el) => getComputedStyle(el).filter)).toContain('brightness');
  await a.page.keyboard.press('Tab');
  await expect(crystal).toBeFocused();
  await a.page.keyboard.press(' ');
  await expect(crystal).toHaveAttribute('data-glow', '1');
  expect(await crystal.locator('img').evaluate((el) => getComputedStyle(el).animationName)).toBe('crystal-shine');
  await a.page.keyboard.press('Tab');
  await expect(book).toBeFocused();
  await a.page.keyboard.press('Enter');
  await expect(book).toHaveAttribute('aria-expanded', 'true');
  await expect(a.page.getByTestId('rule-note')).toContainText('PASS 後本場不再行動');
  await settle(a.page.getByTestId('rule-note'));
  await a.page.screenshot({ path: `${SHOTS}/props-desktop.png` });
  await a.page.keyboard.press('Escape');
  await expect(a.page.getByTestId('rule-note')).toHaveCount(0);
  expect(await beeps(a.page)).toBe(beepsBefore + 3);

  // 靜音後不發聲
  await a.page.getByRole('checkbox', { name: '音效' }).uncheck();
  const muted = await beeps(a.page);
  await lamp.click();
  await expect(lamp).toHaveAttribute('aria-pressed', 'false');
  expect(await beeps(a.page)).toBe(muted);

  // 減少動畫時水晶不播動畫
  await a.page.getByRole('checkbox', { name: '減少動畫' }).check();
  await crystal.click();
  expect(await crystal.locator('img').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

  // 只送出偏好以外的訊息為零：擺設操作沒有任何 WebSocket 送出
  expect(aSent.slice(sentBefore)).toEqual([]);

  // 另一位玩家畫面不受影響；觸控也能操作
  await expect(b.page.getByTestId('prop-lamp')).toHaveAttribute('aria-pressed', 'false');
  await expect(b.page.getByTestId('rule-note')).toHaveCount(0);
  await b.page.getByTestId('prop-book').tap();
  await expect(b.page.getByTestId('rule-note')).toBeVisible();
  await b.page.getByTestId('prop-lamp').tap();
  await expect(b.page.getByTestId('prop-lamp')).toHaveAttribute('aria-pressed', 'true');
  await settle(b.page.getByTestId('rule-note'));
  await b.page.screenshot({ path: `${SHOTS}/props-mobile.png`, fullPage: true });
  await b.page.getByTestId('prop-book').tap();
  await expect(b.page.getByTestId('rule-note')).toHaveCount(0);

  // 下注流程照常
  await expect(a.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  await a.ctx.close();
  await b.ctx.close();
});
