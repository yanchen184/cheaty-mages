import { expect, test, type Page } from '@playwright/test';
import { canBet, createRoom, mySeat, SHOTS, sit, type Player } from './helpers';

/** 計算頁面呼叫 OscillatorNode.start 的次數，即 beep() 實際發聲的次數。 */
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

const beeps = (page: Page) => page.evaluate(() => (window as unknown as { __beeps: number }).__beeps);

/** 在頁面放一個思考中標籤，回傳它的 animation-name。 */
function thinkingAnimation(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.createElement('span');
    el.className = 'tag thinking';
    document.body.append(el);
    const name = getComputedStyle(el).animationName;
    el.remove();
    return name;
  });
}

const motionToggle = (page: Page) => page.getByRole('checkbox', { name: '減少動畫' });
const soundToggle = (page: Page) => page.getByRole('checkbox', { name: '音效' });

test('系統偏好減少動態：預設開啟減少動畫、停用動畫，且不把系統值寫死在本機', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await createRoom(page);
  await expect(motionToggle(page)).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  expect(await thinkingAnimation(page)).toBe('none');
  expect(await page.evaluate(() => localStorage.getItem('cm-prefs'))).toBeNull();
  await page.screenshot({ path: `${SHOTS}/prefs-system-reduce.png` });
  await ctx.close();
});

test('減少動畫開關：手動切換即時生效並在重新整理後保留', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await createRoom(page);
  await expect(motionToggle(page)).not.toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
  expect(await thinkingAnimation(page)).toBe('pulse');

  await motionToggle(page).check();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  expect(await thinkingAnimation(page)).toBe('none');
  await page.reload();
  await expect(motionToggle(page)).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  await page.screenshot({ path: `${SHOTS}/prefs-manual-reduce.png` });
  await ctx.close();
});

test('音效開關：開啟時輪到自己會發聲，關閉後不再發聲且重新整理後保留', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await countBeeps(page);
  await createRoom(page);
  const me: Player = { ctx, page, name: '聽音', seat: -1, frames: [] };
  await sit(me);
  await page.getByTestId('add-bot').click();
  await page.getByRole('button', { name: '我準備好了' }).click();
  await page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  me.seat = await mySeat(page);
  await expect(soundToggle(page)).toBeChecked();

  await expect.poll(() => canBet(page), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => beeps(page)).toBeGreaterThan(0);

  await soundToggle(page).uncheck();
  const before = await beeps(page);
  await page.getByTestId(`number-${(me.seat % 5) + 1}`).click();
  await page.getByRole('button', { name: '確認下注' }).click();
  await expect(page.getByText('輪到你下注')).toHaveCount(0);
  await expect.poll(() => canBet(page).then(async (b) => b || (await page.getByTestId('pass').isVisible())), { timeout: 60_000 }).toBe(true);
  expect(await beeps(page)).toBe(before);
  await page.screenshot({ path: `${SHOTS}/prefs-sound-off.png` });

  await page.reload();
  await expect(soundToggle(page)).not.toBeChecked();
  await ctx.close();
});
