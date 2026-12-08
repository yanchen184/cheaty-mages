import { expect, test, type Locator, type Page } from '@playwright/test';
import { getSpell } from '../src/shared/cards';
import { canBet, canCast, castableOn, closeResult, createRoom, mySeat, openPlayer, SHOTS, sit, stateViews, type Player } from './helpers';

const VIEWPORTS = [
  { tag: 'desktop', size: { width: 1440, height: 900 }, touch: false },
  { tag: 'mobile', size: { width: 390, height: 844 }, touch: true },
] as const;

const GAME_BUDGET = 480_000;
const MIN_TAP = 44;
/** 刻意小於 44px 的控制項：已打出咒語的詳情鈕。牌面本身在選咒語目標時是點擊目標，熱區不能蓋住牌面。 */
const EXEMPT = '.placed-info';

/** 畫面上可見的按鈕與按鈕式連結中，短邊小於 44px 的清單（不含 EXEMPT）。 */
function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(({ min, exempt }) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a.btn, [role="button"]')) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || el.matches(exempt)) continue;
      if (r.bottom < 0 || r.top > innerHeight) continue;
      // 熱區以 ::before 的負 inset 撐大時，以撐大後的尺寸計算
      const before = getComputedStyle(el, '::before');
      const grow = before.content !== 'none' && before.position === 'absolute' ? Math.max(0, -parseFloat(before.top) || 0) : 0;
      const w = r.width + grow * 2;
      const h = r.height + grow * 2;
      if (Math.min(w, h) < min) {
        const id = el.dataset.testid ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 12);
        out.push(`${id} ${Math.round(w)}x${Math.round(h)}`);
      }
    }
    return out;
  }, { min: MIN_TAP, exempt: EXEMPT });
}

/** 頁面沒有橫向捲動。 */
async function expectNoHorizontalOverflow(page: Page, tag: string): Promise<void> {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw, `${tag} 橫向溢出`).toBeLessThanOrEqual(cw);
}

interface Audit {
  shots: string[];
  small: Map<string, string[]>;
}

/** 等畫面上有限次的動畫跑完，避免量到進場縮放中的尺寸。 */
function settleAnimations(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
}

async function checkpoint(p: Player, audit: Audit, name: string): Promise<void> {
  await settleAnimations(p.page);
  await expectNoHorizontalOverflow(p.page, name);
  const small = await smallTargets(p.page);
  if (small.length) audit.small.set(name, small);
  const path = `${SHOTS}/${name}.png`;
  await p.page.screenshot({ path });
  audit.shots.push(path);
}

/** 用點擊（觸控為 tap）施放一張能合法施放的咒語；手上沒有就回傳 false。 */
async function tapCast(p: Player, press: (l: Locator) => Promise<void>): Promise<boolean> {
  const page = p.page;
  const view = stateViews(p).at(-1) as { myHand: Array<{ defId: string }>; seats: Array<{ seat: number } | null> } | undefined;
  const defs = (view?.myHand ?? []).map((c) => c.defId);
  const idx = defs.findIndex((d) => castableOn(p, d, 'fighter') || castableOn(p, d, 'player'));
  if (idx < 0) return false;
  await press(page.getByTestId('hand-card').nth(idx));
  await expect(page.getByTestId('cast-target')).toBeVisible();
  if (getSpell(defs[idx]).target === 'fighter') {
    await press(page.getByTestId('fighter-0').locator('.mana-line'));
    await expect(page.getByTestId('cast-target')).toHaveText('1 號鬥士');
  } else {
    const foe = view!.seats.find((s) => s && s.seat !== p.seat)!.seat;
    await press(page.getByTestId(`seat-${foe}`).locator('.seat-name'));
    await expect(page.getByTestId('cast-target')).toContainText('玩家');
  }
  await press(page.getByTestId('confirm-cast'));
  await expect(page.getByTestId('confirm-cast')).toHaveCount(0);
  return true;
}

test.describe.configure({ timeout: GAME_BUDGET + 120_000 });

for (const vp of VIEWPORTS) {
  test(`走訪 ${vp.tag} ${vp.size.width}：建房→加電腦→開局→下注→施法→補牌→結算→排名→再來一局`, async ({ browser }) => {
    const audit: Audit = { shots: [], small: new Map() };
    const p = await openPlayer(browser, '/', '走訪者', vp.size, { hasTouch: vp.touch });
    const press = (l: Locator) => (vp.touch ? l.tap() : l.click());
    const pre = `walk-${vp.tag}`;

    await p.page.goto('/');
    await checkpoint(p, audit, `${pre}-01-home`);
    await createRoom(p.page);
    await sit(p);
    for (let i = 0; i < 3; i++) await p.page.getByTestId('add-bot').click();
    await expect(p.page.getByTestId('lobby-seat-3')).toContainText('電腦 3');
    await checkpoint(p, audit, `${pre}-02-lobby`);

    await p.page.getByRole('button', { name: '我準備好了' }).click();
    await p.page.getByRole('button', { name: '開始遊戲' }).click();
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);

    const seen = new Set<string>();
    const deadline = Date.now() + GAME_BUDGET;
    while (Date.now() < deadline) {
      const page = p.page;
      if (await page.getByTestId('ranking').isVisible()) break;
      if (await canBet(page)) {
        await page.getByTestId(`number-${(p.seat % 5) + 1}`).click();
        if (!seen.has('bet')) await checkpoint(p, audit, `${pre}-03-bet`);
        await page.getByRole('button', { name: '確認下注' }).click();
        await expect(page.getByText('輪到你下注')).toHaveCount(0);
        seen.add('bet');
      } else if (await canCast(page)) {
        if (!seen.has('cast-turn')) await checkpoint(p, audit, `${pre}-04-cast-turn`);
        seen.add('cast-turn');
        const casted = !seen.has('cast') && (await tapCast(p, press));
        if (casted) {
          seen.add('cast');
          await checkpoint(p, audit, `${pre}-05-after-cast`);
        } else {
          await press(page.getByTestId('pass'));
          await expect(page.getByTestId('pass')).toHaveCount(0);
        }
      } else if (await page.getByTestId('confirm-refresh').isVisible()) {
        if (!seen.has('result') && (await page.getByTestId('round-result').isVisible())) {
          seen.add('result');
          await checkpoint(p, audit, `${pre}-06-round-result`);
        }
        await closeResult(page);
        if (!seen.has('refresh')) await checkpoint(p, audit, `${pre}-07-refresh`);
        seen.add('refresh');
        await page.getByTestId('confirm-refresh').click();
        await expect(page.getByTestId('confirm-refresh')).toHaveCount(0);
      }
      await page.waitForTimeout(150);
    }
    await expect(p.page.getByTestId('ranking')).toBeVisible();
    await expect(p.page.locator('[data-testid="ranking"] li')).toHaveCount(4);
    expect([...seen].sort()).toEqual(['bet', 'cast', 'cast-turn', 'refresh', 'result']);

    const actions = p.page.locator('.ranking-actions');
    await actions.scrollIntoViewIfNeeded();
    await checkpoint(p, audit, `${pre}-08-ranking`);
    for (const id of ['rematch', 'new-room', 'back-lobby']) {
      const box = (await p.page.getByTestId(id).boundingBox())!;
      expect(Math.min(box.width, box.height), `${id} 點擊區`).toBeGreaterThanOrEqual(MIN_TAP);
    }
    await expect(p.page.getByTestId('back-lobby')).toHaveAttribute('href', /^https:\/\/game\.yanchen\.app\/?$/);
    await expect(p.page.getByTestId('new-room')).toHaveAttribute('href', '/');

    await press(p.page.getByTestId('rematch'));
    await expect(p.page.locator('main.table')).toHaveCount(0);
    for (const i of [1, 2, 3]) await expect(p.page.getByTestId(`lobby-seat-${i}`)).toContainText('已準備');
    await expect(p.page.getByRole('button', { name: '我準備好了' })).toBeVisible();
    await checkpoint(p, audit, `${pre}-09-rematch-lobby`);

    const report = [...audit.small].map(([k, v]) => `${k}: ${v.join(', ')}`).join('\n');
    expect(report, `小於 ${MIN_TAP}px 的點擊區`).toBe('');
    await p.ctx.close();
  });
}
