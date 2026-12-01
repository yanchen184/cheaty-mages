import { expect, test, type Locator, type Page } from '@playwright/test';
import { getSpell } from '../src/shared/cards';
import { canBet, canCast, castableOn, createRoom, mySeat, openPlayer, playToEnd, SHOTS, sit, stateViews, whoseTurn, type Player } from './helpers';

const PREFIX = process.env.SHOT_PREFIX ?? 'immersive';
/** 只拍圖、不做版面斷言；用來拍改版前的線上站。 */
const SHOTS_ONLY = process.env.SHOTS_ONLY === '1';

const SETUPS = [
  { name: '艾琳', viewport: { width: 1440, height: 900 } },
  { name: '博爾・長名字的魔法師', viewport: { width: 1280, height: 720 } },
  { name: '卡司', viewport: { width: 1920, height: 1080 } },
  { name: '黛安', viewport: { width: 390, height: 844 }, touch: true },
] as const;

/** 從頁面頂端截一張視窗大小的圖，另存一張整頁圖。 */
async function shot(p: Player, tag: string): Promise<void> {
  await p.page.evaluate(() => window.scrollTo(0, 0));
  await p.page.screenshot({ path: `${SHOTS}/${PREFIX}-${tag}.png` });
  await p.page.screenshot({ path: `${SHOTS}/${PREFIX}-${tag}-full.png`, fullPage: true });
}

/** 輪到的玩家施放第一張能不違規放到鬥士或玩家的咒語；沒有就 PASS。 */
async function castOrPass(p: Player, others: Player[]): Promise<void> {
  const page = p.page;
  const cards = page.getByTestId('hand-card');
  const defs = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
  const pickFighter = defs.findIndex((d) => castableOn(p, d, 'fighter'));
  const pickPlayer = defs.findIndex((d) => castableOn(p, d, 'player'));
  const idx = pickFighter >= 0 ? pickFighter : pickPlayer;
  if (idx < 0) {
    await page.getByTestId('pass').click();
    await expect(page.getByTestId('pass')).toHaveCount(0);
    return;
  }
  const touch = page.viewportSize()!.width < 760;
  const press = (l: Locator, position?: { x: number; y: number }) => (touch ? l.tap({ position }) : l.click({ position }));
  await press(cards.nth(idx));
  await expect(page.getByTestId('cast-target'), `${p.name} 選牌 ${defs[idx]}`).toBeVisible();
  if (getSpell(defs[idx]).target === 'fighter') {
    await press(page.getByTestId('fighter-0').locator('.mana-line'));
    await expect(page.getByTestId('cast-target')).toHaveText('1 號鬥士');
  } else {
    await press(page.getByTestId(`seat-${others[0].seat}`).locator('.seat-name'));
    await expect(page.getByTestId('cast-target')).toHaveText(`玩家 ${others[0].name}`);
  }
  await press(page.getByTestId('confirm-cast'));
  await expect(cards).toHaveCount(defs.length - 1);
  await expect(page.getByTestId('pass')).toHaveCount(0);
  await expect(page.getByTestId('toast')).toHaveCount(0);
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** 牌桌置中、對手有頭像與等於手牌數的牌背、桌邊擺設夠大。 */
async function checkLayout(p: Player, playerCount: number): Promise<void> {
  const page = p.page;
  const vw = page.viewportSize()!;
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  const board = (await page.locator('.board').boundingBox())!;
  const view = stateViews(p).at(-1) as { seats: Array<{ seat: number; handCount: number } | null> };
  const opponents = view.seats.filter((s): s is { seat: number; handCount: number } => s !== null && s.seat !== p.seat);
  expect(opponents).toHaveLength(playerCount - 1);
  for (const s of opponents) {
    const seat = page.getByTestId(`seat-${s.seat}`);
    await expect(seat.locator('img.avatar')).toBeVisible();
    await expect(seat.locator('img.avatar')).toHaveJSProperty('complete', true);
    expect(await seat.locator('img.avatar').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(seat.getByTestId(`backs-${s.seat}`).locator('.mini-back')).toHaveCount(Math.min(s.handCount, 8));
  }
  if (vw.width >= 1080) {
    // 牌桌中線與視窗中線差距 ≤ 2%，寬度至少佔視窗 55%。
    expect(Math.abs(board.x + board.width / 2 - vw.width / 2)).toBeLessThanOrEqual(vw.width * 0.02);
    expect(board.width).toBeGreaterThanOrEqual(vw.width * 0.55);
    for (const prop of ['prop-lamp', 'prop-crystal', 'prop-book']) {
      const box = (await page.getByTestId(prop).boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(72);
    }
    expect(await page.locator('img.decor').count()).toBeGreaterThanOrEqual(3);
    // 等尺寸：號碼卡、鬥士卡、手牌同寬同高（手牌扇形有旋轉，量版面尺寸而非外接框）。
    const sizes = await Promise.all(
      ['.card.number', '.card.fighter', '.hand-card .card'].map((sel) =>
        page
          .locator(sel)
          .first()
          .evaluate((el: HTMLElement) => ({ width: el.offsetWidth, height: el.offsetHeight })),
      ),
    );
    for (const b of sizes) {
      expect(Math.round(b.width)).toBe(Math.round(sizes[0].width));
      expect(Math.round(b.height)).toBe(Math.round(sizes[0].height));
    }
    // 不捲動就看得到整副手牌與行動面板。
    await page.evaluate(() => window.scrollTo(0, 0));
    const bottoms = await page.locator('.hand-card, [data-testid=action]').evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().bottom)),
    );
    expect(Math.max(...bottoms), `手牌與行動面板下緣 ${bottoms.join(',')}`).toBeLessThanOrEqual(vw.height);
  } else {
    expect(board.x).toBeGreaterThanOrEqual(0);
    expect(board.x + board.width).toBeLessThanOrEqual(vw.width + 0.5);
  }
}

test('沉浸式牌桌：四人真實對局，桌面三種尺寸與手機的版面', async ({ browser }) => {
  const open = (s: (typeof SETUPS)[number], url: string) =>
    openPlayer(browser, url, s.name, s.viewport, 'touch' in s ? { hasTouch: true } : {});
  const host = await open(SETUPS[0], '/');
  const url = await createRoom(host.page);
  const players: Player[] = [host];
  for (const s of SETUPS.slice(1)) players.push(await open(s, url));
  for (const p of players) await sit(p);
  for (const p of players) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await players[0].page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of players) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }

  // 下注：前兩位分別單押、雙押，之後截圖其中一位尚未輪到的玩家。
  for (let k = 0; k < 4; k++) {
    const p = await whoseTurn(players, canBet);
    const picks = k === 1 ? [p.seat % 5, (p.seat + 1) % 5] : [p.seat % 5];
    for (const n of picks) await p.page.getByTestId(`number-${n + 1}`).click();
    if (k === 2) for (const q of players) await shot(q, `betting-${q.page.viewportSize()!.width}`);
    await p.page.getByRole('button', { name: '確認下注' }).click();
    await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
  }
  for (const p of players) await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'casting');

  // 施法：兩輪，每人施放一張鬥士或玩家目標的咒語。
  for (let k = 0; k < 8; k++) {
    const p = await whoseTurn(players, canCast);
    await castOrPass(
      p,
      players.filter((q) => q !== p),
    );
  }
  for (const p of players) await expect(p.page.getByTestId('toast')).toHaveCount(0);
  // 等所有人收到最後一筆狀態。
  await players[0].page.waitForTimeout(600);
  for (const p of players) {
    if (!SHOTS_ONLY) await checkLayout(p, 4);
    await shot(p, `casting-${p.page.viewportSize()!.width}`);
  }
  const mobile = players[3];
  await mobile.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await mobile.page.screenshot({ path: `${SHOTS}/${PREFIX}-casting-390-bottom.png` });

  await playToEnd(players, 240_000);
  for (const p of players) await expect(p.page.getByTestId('ranking')).toBeVisible();
  await shot(players[0], 'ranking-1440');
  for (const p of players) await p.ctx.close();
});
