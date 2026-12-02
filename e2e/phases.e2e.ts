import { expect, test, type Locator, type Page } from '@playwright/test';
import { canBet, canCast, castableOn, createRoom, mySeat, phaseOf, reopen, SHOTS, sit, stateViews, openPlayer, type Player } from './helpers';

interface Seat extends Player {
  input: 'keyboard' | 'touch';
}

/** 鍵盤玩家聚焦後按 Enter，觸控玩家用 tap。 */
async function press(p: Seat, target: Locator): Promise<void> {
  if (p.input === 'touch') return target.tap();
  await target.focus();
  await p.page.keyboard.press('Enter');
}

/**
 * 元素在畫面上能被手指點到的一點：從元素框與視窗交集的中心往外找，回傳 elementFromPoint 落在元素內的第一點。
 * 元素框中心可能在視窗外，或被頂部固定標題列蓋住；落點判定用的是 elementFromPoint，所以要找真的點得到的位置。
 */
function touchablePoint(target: Locator): Promise<{ x: number; y: number } | null> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, window.innerWidth);
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, window.innerHeight);
    if (right <= left || bottom <= top) return null;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const candidates: Array<{ x: number; y: number }> = [];
    for (let fy = 0; fy <= 0.45; fy += 0.05) {
      for (const sy of fy === 0 ? [0] : [1, -1]) candidates.push({ x: cx, y: cy + sy * fy * (bottom - top) });
    }
    return candidates.find((p) => { const hit = document.elementFromPoint(p.x, p.y); return !!hit && el.contains(hit); }) ?? null;
  });
}

/** 用 CDP 觸控事件把元素從 from 拖到 to 上手指點得到的位置，在落點停住後放開。 */
async function touchDrag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const start = await touchablePoint(from);
  const end = await touchablePoint(to);
  expect(start, '拖曳起點的手牌在畫面上點得到').not.toBeNull();
  expect(end, '拖曳落點的區域在畫面上點得到').not.toBeNull();
  if (!start || !end) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }],
    });
  }
  // 手指在落點停住再放開；未停留就放開時，下一次輕觸收得到 touch 事件但不會觸發 click。
  await page.waitForTimeout(200);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function handDefs(p: Seat): Promise<string[]> {
  return p.page.getByTestId('hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
}

test('二人局：下注與結算斷線重連、鍵盤與觸控施法、玩家咒語區', async ({ browser }) => {
  const desk = (await openPlayer(browser, '/', '鍵盤艾琳')) as Seat;
  desk.input = 'keyboard';
  const url = await createRoom(desk.page);
  const touch = (await openPlayer(browser, url, '觸控博爾', { width: 1280, height: 900 }, { hasTouch: true })) as Seat;
  touch.input = 'touch';
  const players = [desk, touch];
  for (const p of players) await sit(p);
  for (const p of players) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await desk.page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of players) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }
  const other = (p: Seat) => players.find((q) => q !== p)!;

  const done = { betDrop: false, refreshDrop: false, keyboard: false, touch: false, playerSpell: false };
  const deadline = Date.now() + 160_000;

  while (!(await desk.page.getByTestId('ranking').isVisible())) {
    expect(Date.now()).toBeLessThan(deadline);
    const phase = await phaseOf(desk.page);
    let acted = false;

    for (const p of players) {
      if (phase === 'betting' && (await canBet(p.page))) {
        const pick = p.seat % 5;
        if (!done.betDrop) {
          // 下注階段：選了號碼還沒確認就斷線，重開後回到同座位、同手牌、仍輪到自己。
          await press(p, p.page.getByTestId(`number-${pick + 1}`));
          await expect(p.page.getByTestId('bet-picks')).toHaveText(`#${pick + 1}`);
          const hand = await p.page.getByTestId('hand-card').count();
          await p.page.close();
          await expect(other(p).page.getByTestId('paused')).toBeVisible();
          await expect(other(p).page.getByTestId(`seat-${p.seat}`)).toContainText('離線');
          await reopen(p, url);
          expect(await mySeat(p.page)).toBe(p.seat);
          await expect(p.page.getByText('輪到你下注')).toBeVisible();
          await expect(p.page.getByTestId('bet-picks')).toHaveText('尚未選號');
          await expect(p.page.getByTestId('hand-card')).toHaveCount(hand);
          await expect(other(p).page.getByTestId('paused')).toHaveCount(0);
        }
        await press(p, p.page.getByTestId(`number-${pick + 1}`));
        await expect(p.page.getByTestId('bet-picks')).toHaveText(`#${pick + 1}`);
        await press(p, p.page.getByRole('button', { name: '確認下注' }));
        await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
        await expect(other(p).page.getByTestId(`betcount-${p.seat}`)).toHaveText('1 個');
        if (!done.betDrop) {
          // 確認下注後重新整理：自己的押注號碼還在，對手只看得到數量。
          await p.page.reload();
          await expect(p.page.getByTestId('conn')).toHaveAttribute('data-status', 'open');
          await expect(p.page.getByTestId('my-bet')).toContainText(`#${pick + 1}`);
          for (const v of stateViews(other(p))) expect(JSON.stringify(v.seats)).not.toMatch(/"bet"\s*:/);
          done.betDrop = true;
        }
        acted = true;
      } else if (phase === 'casting' && (await canCast(p.page))) {
        acted = await castTurn(p);
      } else if (phase === 'refresh' && (await p.page.getByTestId('confirm-refresh').isVisible())) {
        if (!done.refreshDrop) {
          // 結算後的補牌階段斷線，重開後仍在補牌、手牌相同、補牌按鈕還在。
          const hand = await p.page.getByTestId('hand-card').count();
          await expect(p.page.getByTestId('round-result')).toBeVisible();
          await p.page.close();
          await expect(other(p).page.getByTestId('paused')).toBeVisible();
          await reopen(p, url);
          expect(await mySeat(p.page)).toBe(p.seat);
          expect(await phaseOf(p.page)).toBe('refresh');
          await expect(p.page.getByTestId('hand-card')).toHaveCount(hand);
          await expect(p.page.getByTestId('confirm-refresh')).toBeVisible();
          await expect(p.page.getByTestId('round-result')).toBeVisible();
          await expect(other(p).page.getByTestId('paused')).toHaveCount(0);
          done.refreshDrop = true;
        }
        if (await p.page.getByTestId('round-result').isVisible()) {
          // 鍵盤玩家按 Esc 關結算，觸控玩家點「前往補牌」。
          if (p.input === 'keyboard') await p.page.keyboard.press('Escape');
          else await press(p, p.page.getByTestId('result-close'));
          await expect(p.page.getByTestId('round-result')).toHaveCount(0);
          await expect(p.page.getByTestId('result-open')).toBeVisible();
        }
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

  for (const p of players) expect(await phaseOf(p.page)).toBe('finished');
  await expect(touch.page.getByTestId('ranking').locator('li')).toHaveCount(2);
  expect(done).toMatchObject({ betDrop: true, refreshDrop: true, keyboard: true, touch: true });
  if (!done.playerSpell) test.info().annotations.push({ type: 'note', description: '本局雙方都沒抽到可施放的玩家咒語，未截玩家咒語區' });
  for (const p of players) await p.ctx.close();

  /** 輪到 p 施法：依序嘗試玩家咒語、鍵盤選鬥士、觸控拖曳，都不適用就 PASS。 */
  async function castTurn(p: Seat): Promise<boolean> {
    const defs = await handDefs(p);
    const cards = p.page.getByTestId('hand-card');
    const before = defs.length;
    const playerIdx = defs.findIndex((d) => castableOn(p, d, 'player'));
    const fighterIdx = defs.findIndex((d) => castableOn(p, d, 'fighter'));

    if (!done.playerSpell && playerIdx >= 0) {
      const foe = other(p);
      const placed = foe.page.getByTestId(`seat-${foe.seat}`).locator('.card.placed');
      const placedBefore = await placed.count();
      await press(p, cards.nth(playerIdx));
      await expect(p.page.getByTestId('cast-target')).toBeVisible();
      await press(p, p.input === 'touch' ? p.page.getByTestId(`seat-${foe.seat}`).locator('.seat-name') : p.page.getByTestId(`seat-${foe.seat}`));
      await expect(p.page.getByTestId('cast-target')).toHaveText(`玩家 ${foe.name}`);
      await press(p, p.page.getByTestId('confirm-cast'));
      await expect(cards).toHaveCount(before - 1);
      await expect(placed).toHaveCount(placedBefore + 1);
      await foe.page.screenshot({ path: `${SHOTS}/player-spells.png` });
      test.info().annotations.push({ type: 'note', description: `${p.name} 以${p.input === 'touch' ? '觸控' : '鍵盤'}把 ${defs[playerIdx]} 施放到 ${foe.name}` });
      done.playerSpell = true;
      return true;
    }

    if (!done.keyboard && p.input === 'keyboard' && fighterIdx >= 0) {
      await cards.nth(fighterIdx).focus();
      await p.page.keyboard.press('Enter');
      await expect(p.page.getByTestId('cast-target')).toBeVisible();
      const fighter = p.page.getByTestId('fighter-0');
      await expect(fighter).toHaveAttribute('tabindex', '0');
      await fighter.focus();
      await p.page.keyboard.press('Enter');
      await expect(p.page.getByTestId('cast-target')).toHaveText('1 號鬥士');
      await p.page.getByTestId('confirm-cast').focus();
      await p.page.keyboard.press('Enter');
      await expect(cards).toHaveCount(before - 1);
      await expect(other(p).page.getByTestId(`handcount-${p.seat}`)).toHaveText(String(before - 1));
      done.keyboard = true;
      return true;
    }

    if (!done.touch && p.input === 'touch' && fighterIdx >= 0) {
      await touchDrag(p.page, cards.nth(fighterIdx), p.page.getByTestId('fighter-1'));
      await expect(p.page.getByTestId('cast-target')).toHaveText('2 號鬥士');
      const confirmBtn = p.page.getByTestId('confirm-cast');
      await expect(confirmBtn).toBeEnabled();
      await confirmBtn.tap();
      await expect(p.page.getByTestId('cast-target')).toHaveCount(0);
      await expect(cards).toHaveCount(before - 1);
      await expect(other(p).page.getByTestId(`handcount-${p.seat}`)).toHaveText(String(before - 1));
      done.touch = true;
      return true;
    }

    await press(p, p.page.getByTestId('pass'));
    await expect(p.page.getByTestId('pass')).toHaveCount(0);
    return true;
  }
});
