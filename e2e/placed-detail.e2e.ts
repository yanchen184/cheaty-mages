import { expect, test, type Browser, type Locator } from '@playwright/test';
import { getSpell } from '../src/shared/cards';
import { REFRESH_DRAW } from '../src/shared/types';
import { canBet, canCast, castableOn, closeResult, createRoom, phaseOf, SHOTS, sit, type Player } from './helpers';

type Input = 'touch' | 'keyboard';
interface Seat extends Player {
  input: Input;
  sent: string[];
}

/** 開分頁前先掛好收送 WebSocket 訊息的紀錄。 */
async function openSeat(browser: Browser, url: string, name: string, input: Input): Promise<Seat> {
  const ctx =
    input === 'touch'
      ? await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        })
      : await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await ctx.newPage();
  const frames: string[] = [];
  const sent: string[] = [];
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => typeof f.payload === 'string' && frames.push(f.payload));
    ws.on('framesent', (f) => typeof f.payload === 'string' && sent.push(f.payload));
  });
  await page.goto(url);
  return { ctx, page, name, seat: -1, frames, input, sent };
}

async function press(p: Seat, target: Locator): Promise<void> {
  if (p.input === 'touch') return target.tap();
  await target.focus();
  await p.page.keyboard.press('Enter');
}

const settle = (l: Locator) => l.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));

type Goal = 'enchant' | 'direct' | 'player';
interface Expected {
  defId: string;
  /** 這位觀看者只能看到牌背。 */
  hidden: boolean;
  context: string;
}

test.describe.configure({ timeout: 300_000 });

test('已打出咒語詳情：鬥士區與玩家區、正面與覆蓋牌，觸控與鍵盤開關不誤動作、不洩漏覆蓋內容', async ({ browser }) => {
  const hostPage = await browser.newPage();
  const url = await createRoom(hostPage);
  await hostPage.close();
  const desk = await openSeat(browser, url, '鍵盤詳情', 'keyboard');
  const touch = await openSeat(browser, url, '觸控詳情', 'touch');
  const players = [desk, touch];
  for (const p of players) await sit(p);
  for (const p of players) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await desk.page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of players) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = Number(
      (await p.page.locator('section.seat:has(.tag.me)').getAttribute('data-testid'))!.replace('seat-', ''),
    );
  }
  const other = (p: Seat) => players.find((q) => q !== p)!;

  const done: Record<Goal, boolean> = {
    enchant: false,
    direct: false,
    player: false,
  };
  const shots = { mobile: false, hidden: false, desktop: false };
  const deadline = Date.now() + 240_000;

  while (!(done.enchant && done.direct && done.player) && !(await desk.page.getByTestId('ranking').isVisible())) {
    expect(Date.now()).toBeLessThan(deadline);
    const phase = await phaseOf(desk.page);
    let acted = false;
    for (const p of players) {
      if (phase === 'betting' && (await canBet(p.page))) {
        await press(p, p.page.getByTestId(`number-${(p.seat % 5) + 1}`));
        await press(p, p.page.getByRole('button', { name: '確認下注' }));
        await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
        acted = true;
      } else if (phase === 'casting' && (await canCast(p.page))) {
        acted = await castTurn(p);
      } else if (phase === 'refresh' && (await p.page.getByTestId('confirm-refresh').isVisible())) {
        await closeResult(p.page);
        if (!done.player) await discardForPlayerSpell(p);
        await press(p, p.page.getByTestId('confirm-refresh'));
        await expect(p.page.getByTestId('confirm-refresh')).toHaveCount(0);
        acted = true;
      }
      if (acted) {
        await expect(p.page.getByTestId('toast')).toHaveCount(0);
        break;
      }
    }
    await desk.page.waitForTimeout(acted ? 120 : 200);
  }

  expect(done.enchant, '鬥士區覆蓋牌').toBe(true);
  expect(done.direct, '鬥士區正面牌').toBe(true);
  if (!done.player)
    test.info().annotations.push({
      type: 'note',
      description: '本局雙方都沒抽到可施放的玩家咒語，玩家區未驗',
    });
  for (const p of players) await p.ctx.close();

  /** 補牌階段棄掉最多 REFRESH_DRAW 張不能施放在玩家身上的牌，換牌找玩家咒語。 */
  async function discardForPlayerSpell(p: Seat): Promise<void> {
    const cards = p.page.getByTestId('hand-card');
    const defs = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
    const picks = defs
      .map((d, i) => (getSpell(d).target === 'player' ? -1 : i))
      .filter((i) => i >= 0)
      .slice(0, REFRESH_DRAW);
    for (const i of picks) {
      await press(p, cards.nth(i));
      await expect(cards.nth(i)).toHaveAttribute('aria-pressed', 'true');
    }
  }

  /** 依尚缺的情境挑一張可合法施放的牌；沒有就 PASS。 */
  async function castTurn(p: Seat): Promise<boolean> {
    const defs = await p.page
      .getByTestId('hand-card')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
    const pick = (goal: Goal) =>
      defs.findIndex((d) => {
        const type = getSpell(d).type;
        if (goal === 'player') return castableOn(p, d, 'player');
        return castableOn(p, d, 'fighter') && type === goal;
      });
    const goal = (['player', 'enchant', 'direct'] as Goal[]).find((g) => !done[g] && pick(g) >= 0);
    if (!goal) {
      await press(p, p.page.getByTestId('pass'));
      await expect(p.page.getByTestId('pass')).toHaveCount(0);
      return true;
    }
    const idx = pick(goal);
    const defId = defs[idx];
    const foe = other(p);
    const zone = goal === 'player' ? `seat-${foe.seat}` : 'fighter-0';
    const slots = (q: Seat) => q.page.getByTestId(zone).locator('.placed-slot');
    const before = await slots(p).count();

    await press(p, p.page.getByTestId('hand-card').nth(idx));
    await expect(p.page.getByTestId('cast-target')).toBeVisible();
    if (goal === 'player') {
      await press(p, p.input === 'touch' ? p.page.getByTestId(zone).locator('.seat-name') : p.page.getByTestId(zone));
      await expect(p.page.getByTestId('cast-target')).toHaveText(`玩家 ${foe.name}`);
    } else if (p.input === 'touch') {
      await p.page.getByTestId(zone).locator('.card.fighter').tap();
      await expect(p.page.getByTestId('cast-target')).toHaveText('1 號鬥士');
    } else {
      await p.page.getByTestId(zone).focus();
      await p.page.keyboard.press('Enter');
      await expect(p.page.getByTestId('cast-target')).toHaveText('1 號鬥士');
    }
    await press(p, p.page.getByTestId('confirm-cast'));
    for (const q of players) await expect(slots(q)).toHaveCount(before + 1);

    const enchant = goal === 'enchant';
    const placedBy = `${p.name} 施放`;
    // 施放者看自己的牌：覆蓋牌也看得到內容
    await checkSlot(p, slots(p).nth(before), {
      defId,
      hidden: false,
      context: enchant ? '你覆蓋的咒語，其他玩家看不到內容' : placedBy,
    });
    // 對手：正面牌看完整內容，覆蓋牌只看到牌背
    await checkSlot(foe, slots(foe).nth(before), {
      defId,
      hidden: enchant,
      context: enchant ? `${p.name} 覆蓋` : placedBy,
    });
    test.info().annotations.push({
      type: 'note',
      description: `${goal}: ${p.name} 以${p.input === 'touch' ? '觸控' : '鍵盤'}把 ${defId} 施放到 ${zone}`,
    });
    done[goal] = true;
    return true;
  }

  /** 開關一張已打出咒語的詳情，檢查內容、焦點與零副作用。 */
  async function checkSlot(viewer: Seat, slot: Locator, want: Expected): Promise<void> {
    const page = viewer.page;
    const spell = getSpell(want.defId);
    const info = slot.getByTestId('card-info');
    const dialog = page.getByTestId('card-detail');
    if (want.hidden) {
      await expect(slot.locator('.card.back')).toBeVisible();
      await expect(info).not.toHaveAttribute('data-def', /.*/);
      const html = await slot.evaluate((el) => el.outerHTML);
      expect(html).not.toContain(want.defId);
      expect(html).not.toContain(spell.name);
    }
    const sentBefore = viewer.sent.length;
    const pressedBefore = await page.locator('[data-testid="hand-card"][aria-pressed="true"]').count();
    const handBefore = await page.getByTestId('hand-card').count();

    await press(viewer, info);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: '關閉' })).toBeFocused();
    await expect(dialog.getByRole('heading')).toHaveText(want.hidden ? '覆蓋的咒語' : spell.name);
    await expect(dialog.getByTestId('card-detail-context')).toHaveText(want.context);
    await expect(dialog.getByTestId('card-detail-text')).toHaveText(
      want.hidden ? '翻開前只有施放者看得到內容。' : spell.text,
    );
    if (want.hidden) {
      const text = await dialog.evaluate((el) => el.outerHTML);
      expect(text).not.toContain(spell.name);
      expect(text).not.toContain(spell.text);
      expect(text).not.toContain(want.defId);
    } else {
      const m = await dialog.getByTestId('card-detail-text').evaluate((el) => ({
        font: parseFloat(getComputedStyle(el).fontSize),
        clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
      }));
      expect(m.font).toBeGreaterThanOrEqual(15);
      expect(m.clipped).toBe(false);
    }
    const box = (await dialog.boundingBox())!;
    const vw = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vw.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vw.height);

    const shot = want.hidden ? 'hidden' : viewer.input === 'touch' ? 'mobile' : 'desktop';
    if (!shots[shot]) {
      await settle(dialog);
      await page.screenshot({ path: `${SHOTS}/placed-detail-${shot}.png` });
      shots[shot] = true;
    }

    if (viewer.input === 'touch') {
      await dialog.getByRole('button', { name: '關閉' }).tap();
      await expect(dialog).toHaveCount(0);
      await expect(info).toBeFocused();
      // 點背景也能關閉
      await info.tap();
      await expect(dialog).toBeVisible();
      await page.touchscreen.tap(4, 4);
      await expect(dialog).toHaveCount(0);
    } else {
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(info).toBeFocused();
      await page.keyboard.press(' ');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(info).toBeFocused();
    }

    expect(viewer.sent.slice(sentBefore)).toEqual([]);
    await expect(page.locator('[data-testid="hand-card"][aria-pressed="true"]')).toHaveCount(pressedBefore);
    await expect(page.getByTestId('hand-card')).toHaveCount(handBefore);
    await expect(page.getByTestId('confirm-cast')).toHaveCount(0);
    await expect(page.getByTestId('cast-target')).toHaveCount(0);
  }
});
