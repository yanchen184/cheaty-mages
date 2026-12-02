import { expect, test, type Page } from '@playwright/test';
import type { ServerMessage } from '../src/shared/protocol';
import type { GameState } from '../src/shared/types';
import { viewFor } from '../src/shared/view';
import { betAll, newGame, passAll, setJudge } from '../tests/helpers';
import { SHOTS } from './helpers';

const NAMES = ['退場測試・桌面玩家', '手機玩家'];

/** 鐵面判官（魔力上限 8，超過退場），五位鬥士各中兩張石化凝視與一張鼓舞，全員超過上限。 */
function allEjectedState(): GameState {
  const draft = structuredClone(setJudge(newGame(2), 'iron'));
  draft.seats.forEach((p, i) => {
    if (p) p.name = NAMES[i];
  });
  draft.fighters = draft.fighters.map((f, i) => ({
    ...f,
    spells: ['stone', 'stone', 'cheer'].map((defId, k) => ({
      uid: `z${i}${k}`,
      defId,
      ownerSeat: k % 2,
      faceDown: defId === 'stone',
      foul: false,
    })),
  }));
  return passAll(betAll(draft, { 0: [0], 1: [1, 2] }));
}

/** 這一頁的 WebSocket 不連伺服器：收到 hello 就回座位與引擎產生的視圖。 */
async function serveState(page: Page, state: GameState, seat: number): Promise<void> {
  await page.routeWebSocket(/\/ws\//, (ws) => {
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { t: string };
      if (msg.t !== 'hello') return;
      const welcome: ServerMessage = { t: 'welcome', seat, token: `t${seat}` };
      const view: ServerMessage = { t: 'state', view: viewFor(state, seat) };
      ws.send(JSON.stringify(welcome));
      ws.send(JSON.stringify(view));
    });
  });
}

const VIEWERS = [
  { seat: 0, tag: '1440', viewport: { width: 1440, height: 900 }, touch: false },
  { seat: 1, tag: '390', viewport: { width: 390, height: 844 }, touch: true },
] as const;

test('全員鬥士退場：結算框顯示無勝者、每位鬥士退場、全員 0 賞金，本場不計並重打', async ({ browser }) => {
  const state = allEjectedState();
  const r = state.lastResult!;
  expect(r.winner).toBeNull();
  expect(r.counted).toBe(false);
  expect(r.fighters.every((f) => f.judgement === 'eject')).toBe(true);

  for (const v of VIEWERS) {
    const ctx = await browser.newContext({ viewport: v.viewport, hasTouch: v.touch, isMobile: v.touch });
    const page = await ctx.newPage();
    await serveState(page, state, v.seat);
    await page.goto('/r/EJECTA');

    const sheet = page.getByTestId('round-result');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('不計場次');
    await expect(page.getByTestId('result-winner')).toContainText('無勝者');
    await expect(page.getByTestId('result-tie')).toHaveCount(0);
    await expect(page.getByTestId('result-next')).toHaveText(new RegExp(`本場不計場次，重打第 ${r.round} 場。`));

    const rows = page.getByTestId('result-fighter');
    await expect(rows).toHaveCount(r.fighters.length);
    for (const f of r.fighters) {
      const row = rows.nth(f.index);
      await expect(row).toHaveClass(/\bout\b/);
      await expect(row).not.toHaveClass(/\bwin\b/);
      await expect(row).toContainText(`魔力 ${f.mana}／${r.manaLimit}`);
    }

    const payouts = page.getByTestId('result-payout');
    await expect(payouts).toHaveCount(r.payouts.length);
    for (const [i, p] of r.payouts.entries()) {
      const row = payouts.nth(i);
      await expect(row).toHaveAttribute('data-seat', String(p.seat));
      await expect(row).not.toHaveClass(/\bhit\b/);
      await expect(row.locator('.settle-gold b')).toHaveText(String(p.goldAfter));
      expect(p.total).toBe(0);
    }

    await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/all-ejected-${v.tag}.png` });
    if (v.touch) {
      await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await page.screenshot({ path: `${SHOTS}/all-ejected-${v.tag}-bottom.png` });
    }

    // 關掉結算框後，牌桌上五位鬥士都蓋上退場章。
    await (v.touch ? page.getByTestId('result-close').tap() : page.getByTestId('result-close').click());
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.card.fighter.ejected')).toHaveCount(r.fighters.length);
    await ctx.close();
  }
});
