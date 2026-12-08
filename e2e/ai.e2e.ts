import { expect, test, type Page } from '@playwright/test';
import { canBet, canCast, closeResult, createRoom, mySeat, openPlayer, reopen, SHOTS, sit, stateViews, type Player } from './helpers';

const GAME_BUDGET = 480_000;

/** 記錄頁面上出現過的電腦思考標籤與拿牌提示。 */
async function watchBotCues(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    (window as unknown as { __botCues: Set<string> }).__botCues = seen;
    const scan = () =>
      document.querySelectorAll('[data-testid^="thinking-"],[data-testid^="dragging-"]').forEach((el) => {
        seen.add(el.getAttribute('data-testid') ?? '');
      });
    new MutationObserver(scan).observe(document, { subtree: true, childList: true });
  });
}

function botCues(page: Page): Promise<string[]> {
  return page.evaluate(() => [...((window as unknown as { __botCues?: Set<string> }).__botCues ?? [])]);
}

async function openHuman(browser: Parameters<typeof openPlayer>[0], url: string, name: string): Promise<Player> {
  const p = await openPlayer(browser, '/', name);
  await watchBotCues(p.page);
  await p.page.goto(url);
  return p;
}

/** 真人輪到就下注／PASS／補牌；電腦由伺服器自行行動。途中各截一次思考中與拿牌中的畫面。 */
async function playWithBots(humans: Player[], shotPrefix: string | null): Promise<void> {
  const page0 = humans[0].page;
  const deadline = Date.now() + GAME_BUDGET;
  let thinkingShot = shotPrefix === null;
  let dragShot = shotPrefix === null;
  while (Date.now() < deadline) {
    if (await page0.getByTestId('ranking').isVisible()) return;
    if (!thinkingShot && (await page0.locator('[data-testid^="thinking-"]').count()) > 0) {
      await page0.screenshot({ path: `${SHOTS}/${shotPrefix}-thinking.png` });
      thinkingShot = true;
    }
    if (!dragShot && (await page0.locator('[data-testid^="dragging-"]').count()) > 0) {
      await page0.screenshot({ path: `${SHOTS}/${shotPrefix}-dragging.png` });
      dragShot = true;
    }
    for (const p of humans) {
      const page = p.page;
      if (await canBet(page)) {
        await page.getByTestId(`number-${(p.seat % 5) + 1}`).click();
        await page.getByRole('button', { name: '確認下注' }).click();
        await expect(page.getByText('輪到你下注')).toHaveCount(0);
      } else if (await canCast(page)) {
        await page.getByTestId('pass').click();
        await expect(page.getByTestId('pass')).toHaveCount(0);
      } else if (await page.getByTestId('confirm-refresh').isVisible()) {
        await closeResult(page);
        await page.getByTestId('confirm-refresh').click();
        await expect(page.getByTestId('confirm-refresh')).toHaveCount(0);
      }
    }
    await page0.waitForTimeout(150);
  }
  throw new Error('對局沒有在時限內結束');
}

/** 真人收到的 state 與 drag 訊息不含其他座位的手牌、押注內容與覆蓋牌牌面。 */
function assertSecrecy(p: Player): void {
  let checked = 0;
  for (const view of stateViews(p)) {
    if (view.phase === 'lobby' || view.phase === 'finished') continue;
    const seats = view.seats as Array<Record<string, unknown> | null>;
    const fighters = view.fighters as Array<{ spells: Array<Record<string, unknown>> }>;
    const judge = view.judge as { spells: Array<Record<string, unknown>> } | null;
    for (const s of seats) {
      if (!s) continue;
      expect(Object.keys(s)).not.toContain('hand');
      expect(Object.keys(s)).not.toContain('bet');
    }
    const spells = [...seats.flatMap((s) => (s?.zone as Array<Record<string, unknown>>) ?? []), ...fighters.flatMap((f) => f.spells), ...(judge?.spells ?? [])];
    for (const sp of spells) {
      if (sp.faceDown && sp.ownerSeat !== p.seat) expect(Object.keys(sp).sort()).toEqual(['faceDown', 'ownerSeat']);
    }
    checked += 1;
  }
  expect(checked).toBeGreaterThan(5);
  const drags = p.frames.map((f) => JSON.parse(f) as Record<string, unknown>).filter((m) => m.t === 'drag');
  for (const d of drags) expect(Object.keys(d).sort()).toEqual(['phase', 'seat', 't', 'zone']);
}

async function startAsHost(host: Player, others: Player[] = []): Promise<void> {
  for (const p of [host, ...others]) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await host.page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of [host, ...others]) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }
}

test.describe.configure({ timeout: GAME_BUDGET + 120_000 });

test('等候室：房主新增與移除電腦玩家，至少一位真人且真人準備後才能開始', async ({ browser }) => {
  const host = await openPlayer(browser, '/', '房主');
  const url = await createRoom(host.page);
  const guest = await openPlayer(browser, url, '旁人');
  await sit(host);
  await sit(guest);
  await expect(guest.page.getByTestId('add-bot')).toHaveCount(0);
  await host.page.getByTestId('add-bot').click();
  await host.page.getByTestId('add-bot').click();
  await expect(host.page.getByTestId('add-bot')).toHaveCount(0);
  for (const i of [2, 3]) {
    await expect(host.page.getByTestId(`lobby-seat-${i}`)).toContainText(`電腦 ${i - 1}`);
    await expect(host.page.getByTestId(`lobby-seat-${i}`)).toContainText('已準備');
    await expect(guest.page.getByTestId(`lobby-seat-${i}`)).toContainText('電腦');
  }
  await expect(guest.page.getByTestId('remove-bot-2')).toHaveCount(0);
  await expect(host.page.getByTestId('start-blocker')).toContainText('所有人都要按準備');
  await host.page.screenshot({ path: `${SHOTS}/ai-lobby.png` });
  await host.page.getByTestId('remove-bot-2').click();
  await expect(host.page.getByTestId('lobby-seat-2')).toContainText('空位');
  await expect(guest.page.getByTestId('lobby-seat-2')).toContainText('空位');
  await host.page.getByTestId('add-bot').click();
  await expect(host.page.getByTestId('lobby-seat-2')).toContainText('電腦 1');
  await guest.page.getByRole('button', { name: '離開座位' }).click();
  await host.page.getByRole('button', { name: '離開座位' }).click();
  for (const i of [0, 1, 2, 3]) await expect(guest.page.getByTestId(`lobby-seat-${i}`)).toContainText('空位');
});

test('一位真人＋一台電腦：二人局打完三回合', async ({ browser }) => {
  const human = await openHuman(browser, '/', '單人');
  await createRoom(human.page);
  await sit(human);
  await human.page.getByTestId('add-bot').click();
  await startAsHost(human);
  await playWithBots([human], null);
  await expect(human.page.getByTestId('ranking')).toContainText('電腦 1');
  await expect(human.page.locator('[data-testid="ranking"] li')).toHaveCount(2);
  await expect(human.page.getByTestId('round-result').getByTestId('result-two-player')).toHaveText('二人實驗模式');
  expect((await botCues(human.page)).some((c) => c.startsWith('thinking-'))).toBe(true);
  assertSecrecy(human);
});

test('兩位真人＋一台電腦：混合局，真人斷線時電腦暫停，重連後打完三回合', async ({ browser }) => {
  const a = await openHuman(browser, '/', '甲');
  const url = await createRoom(a.page);
  const b = await openHuman(browser, url, '乙');
  await sit(a);
  await a.page.getByTestId('add-bot').click();
  await sit(b);
  await startAsHost(a, [b]);

  await b.page.close();
  await expect(a.page.getByTestId('paused')).toContainText('乙');
  const before = stateViews(a).at(-1)?.version;
  await a.page.waitForTimeout(5_000);
  expect(stateViews(a).at(-1)?.version).toBe(before);
  await expect(a.page.locator('[data-testid^="thinking-"]')).toHaveCount(0);
  await a.page.screenshot({ path: `${SHOTS}/ai-paused.png` });
  await reopen(b, url);
  await expect(a.page.getByTestId('paused')).toHaveCount(0);

  await playWithBots([a, b], null);
  await expect(a.page.locator('[data-testid="ranking"] li')).toHaveCount(3);
  const result = a.page.getByTestId('round-result');
  await expect(result).toBeVisible();
  await expect(result.getByRole('heading', { name: '最終排名' })).toBeVisible();
  await expect(result.getByRole('heading', { name: /^第 \d+ 場結算明細$/ })).toBeVisible();
  await expect(result.getByTestId('result-payout')).toHaveCount(3);
  await expect(result.getByTestId('result-two-player')).toHaveCount(0);
  assertSecrecy(a);
});

test('一位真人＋三台電腦：四人局打完三回合，看得到思考中與拿牌提示，且不洩漏電腦的隱藏資訊', async ({ browser }) => {
  const human = await openHuman(browser, '/', '主角');
  await createRoom(human.page);
  await sit(human);
  for (let i = 0; i < 3; i++) await human.page.getByTestId('add-bot').click();
  await expect(human.page.getByTestId('lobby-seat-3')).toContainText('電腦 3');
  await startAsHost(human);
  await playWithBots([human], 'ai-table');
  await expect(human.page.locator('[data-testid="ranking"] li')).toHaveCount(4);
  await human.page.screenshot({ path: `${SHOTS}/ai-ranking.png`, fullPage: true });
  const cues = await botCues(human.page);
  expect(cues.some((c) => c.startsWith('thinking-'))).toBe(true);
  expect(cues.some((c) => c.startsWith('dragging-'))).toBe(true);
  expect(cues.filter((c) => c.endsWith(`-${human.seat}`))).toEqual([]);
  assertSecrecy(human);
});
