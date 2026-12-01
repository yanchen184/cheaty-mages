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

/** 用 CDP 觸控事件把元素從 from 拖到 to 的中心，在落點停住後放開。 */
async function touchDrag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const { height } = page.viewportSize()!;
  for (const pt of [start, end]) {
    expect(pt.y).toBeGreaterThan(0);
    expect(pt.y).toBeLessThan(height);
  }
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
