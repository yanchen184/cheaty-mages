import { expect, test, type Page } from '@playwright/test';
import { getJudge } from '../src/shared/cards';
import { MAX_NAME_LENGTH, type RoundResult } from '../src/shared/types';
import { canBet, canCast, closeResult, createRoom, mySeat, openPlayer, SHOTS, sit, stateViews, type Player } from './helpers';

const LONG_NAME = '超長暱稱測試用的巫師名字一二三四五六七八'.slice(0, MAX_NAME_LENGTH);

test.describe.configure({ timeout: 480_000 });

function latestResult(p: Player): RoundResult {
  const views = stateViews(p).filter((v) => v.lastResult);
  const r = views.at(-1)?.lastResult as RoundResult | undefined;
  if (!r) throw new Error('沒有收到結算資料');
  return r;
}

/** 真人下注並 PASS，直到結算框出現。 */
async function playUntilResult(p: Player, betNumber: number): Promise<void> {
  const page = p.page;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (await page.getByTestId('round-result').isVisible()) return;
    if (await canBet(page)) {
      await page.getByTestId(`number-${betNumber}`).click();
      await page.getByRole('button', { name: '確認下注' }).click();
      await expect(page.getByText('輪到你下注')).toHaveCount(0);
    } else if (await canCast(page)) {
      await page.getByTestId('pass').click();
      await expect(page.getByTestId('pass')).toHaveCount(0);
    } else if (await page.getByTestId('confirm-refresh').isVisible()) {
      // 進入補牌階段時結算框與補牌鈕同時出現；結算框還開著代表這一場還沒看過。
      if (await page.getByTestId('round-result').isVisible()) return;
      await page.getByTestId('confirm-refresh').click();
      await expect(page.getByTestId('confirm-refresh')).toHaveCount(0);
    }
    await page.waitForTimeout(150);
  }
  throw new Error('結算框沒有在時限內出現');
}

/** 結算框內容逐項對照伺服器送來的 lastResult。 */
async function assertSheetMatches(page: Page, r: RoundResult, names: string[]): Promise<void> {
  const sheet = page.getByTestId('round-result');
  await expect(sheet).toContainText(`第 ${r.round} 場結算`);
  await expect(sheet.getByTestId('result-judge')).toContainText(getJudge(r.judgeId).name);
  await expect(sheet.getByTestId('result-judge')).toContainText(String(r.baseManaLimit));
  const fighters = sheet.getByTestId('result-fighter');
  await expect(fighters).toHaveCount(r.fighters.length);
  for (const f of r.fighters) {
    const row = sheet.locator(`[data-testid="result-fighter"][data-index="${f.index}"]`);
    await expect(row.getByTestId('result-calc')).toContainText(`基礎 ${f.basePower}`);
    await expect(row.getByTestId('result-calc')).toContainText(`＝ ${f.finalPower ?? '退場'}`);
  }
  const winner = sheet.getByTestId('result-winner');
  if (r.winner === null) await expect(winner).toContainText('無勝者');
  else await expect(winner).toContainText(`最終戰力 ${r.fighters[r.winner].finalPower}`);
  await expect(sheet.getByTestId('result-payout')).toHaveCount(r.payouts.length);
  for (const pay of r.payouts) {
    const row = sheet.locator(`[data-testid="result-payout"][data-seat="${pay.seat}"]`);
    await expect(row).toContainText(names[pay.seat]);
    await expect(row).toContainText(`押 ${pay.bet.map((n) => `${n + 1} 號`).join('、')}`);
    await expect(row).toContainText(`＋${pay.total}`);
    await expect(row).toContainText(`目前 ${pay.goldAfter} 金幣`);
  }
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.getByTestId('round-result').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const vp of [
  { name: '1440', size: { width: 1440, height: 960 }, touch: false },
  { name: '390', size: { width: 390, height: 844 }, touch: true },
]) {
  test(`首頁 ${vp.name}：建立與加入兩個入口、電腦玩家說明、房號格式錯誤提示，不橫向捲動`, async ({ browser }) => {
    const p = await openPlayer(browser, '/', '訪客', vp.size, { hasTouch: vp.touch });
    const page = p.page;
    await expect(page.getByRole('heading', { name: '開新房間' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '加入朋友的房間' })).toBeVisible();
    await expect(page.getByText('新增電腦玩家')).toBeVisible();
    await expect(page.locator('.home-steps li')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/home-${vp.name}.png`, fullPage: true });
    await page.getByLabel('房號（6 碼英數，不含 I、O、0、1）').fill('AB0');
    await page.getByRole('button', { name: '加入', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('房號是 6 碼英數');
    await expect(page).toHaveURL(/\/$/);
    const url = await createRoom(page);
    const code = url.slice(-6);
    await expect(page.getByTestId('lobby-room-code')).toHaveText(code);
    await page.goto('/');
    await page.getByLabel('房號（6 碼英數，不含 I、O、0、1）').fill(code.toLowerCase());
    await page.getByRole('button', { name: '加入', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${code}$`));
    await expect(page.getByTestId('seat-list')).toBeVisible();
    await p.ctx.close();
  });
}

test('每場結算：裁判、鬥士戰力計算、勝者、每位下注與賞金都與引擎結果一致，長名稱在桌面與手機不溢出', async ({ browser }) => {
  const human = await openPlayer(browser, '/', LONG_NAME);
  await createRoom(human.page);
  await sit(human);
  await human.page.getByTestId('add-bot').click();
  await human.page.getByTestId('add-bot').click();
  await human.page.getByRole('button', { name: '我準備好了' }).click();
  await human.page.getByRole('button', { name: '開始遊戲' }).click();
  await expect(human.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
  human.seat = await mySeat(human.page);
  const names = [LONG_NAME, '電腦 1', '電腦 2'];

  await playUntilResult(human, 1);
  const sheet = human.page.getByTestId('round-result');
  await expect(sheet).toBeVisible();
  const r1 = latestResult(human);
  await assertSheetMatches(human.page, r1, names);
  await expect(sheet.getByTestId('result-next')).toContainText(r1.counted ? `第 ${r1.round + 1}／3 場` : `重打第 ${r1.round} 場`);
  await expect(sheet.getByTestId('result-close')).toBeFocused();
  await noHorizontalOverflow(human.page);
  await human.page.screenshot({ path: `${SHOTS}/settlement-1440.png` });

  await human.page.setViewportSize({ width: 390, height: 844 });
  await noHorizontalOverflow(human.page);
  const box = await sheet.boundingBox();
  expect(box?.width).toBeLessThanOrEqual(390);
  await human.page.screenshot({ path: `${SHOTS}/settlement-390.png` });
  await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await human.page.screenshot({ path: `${SHOTS}/settlement-390-bottom.png` });

  await human.page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await human.page.getByTestId('result-open').click();
  await expect(human.page.getByTestId('round-result')).toBeVisible();
  await human.page.setViewportSize({ width: 1440, height: 960 });

  const deadline = Date.now() + 360_000;
  while (!(await human.page.getByTestId('ranking').isVisible())) {
    if (Date.now() > deadline) throw new Error('對局沒有在時限內結束');
    await playUntilResult(human, 2);
    if (await human.page.getByTestId('ranking').isVisible()) break;
    await closeResult(human.page);
  }
  const last = latestResult(human);
  await assertSheetMatches(human.page, last, names);
  await expect(human.page.getByTestId('result-next')).toHaveCount(0);
  await expect(human.page.locator('[data-testid="ranking"] li')).toHaveCount(3);
  await expect(human.page.getByTestId('result-close')).toHaveText('查看牌桌');
  expect(await human.page.getByTestId('round-result').evaluate((el) => el.scrollTop)).toBe(0);
  await expect(human.page.getByTestId('result-close')).toBeFocused();
  await human.page.getByTestId('ranking').scrollIntoViewIfNeeded();
  await human.page.screenshot({ path: `${SHOTS}/settlement-final-1440.png` });
});
