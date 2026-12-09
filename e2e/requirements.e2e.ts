import { expect, test, type Page } from '@playwright/test';
import { HAND_LIMIT } from '../src/shared/types';
import { canBet, canCast, castableOn, closeResult, createRoom, mySeat, openPlayer, sit, stateViews, type Player } from './helpers';

/** 對照尊上的原始需求逐條驗，截圖供測試報告使用（docs/images/req-*.png）。 */
const SHOT = (name: string) => `docs/images/req-${name}.png`;
const GAME_BUDGET = 420_000;

function handDefs(page: Page): Promise<string[]> {
  return page.getByTestId('hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
}

async function pickZone(page: Page, testId: string): Promise<void> {
  const zone = page.getByTestId(testId);
  const box = (await zone.boundingBox())!;
  await zone.click({ position: { x: box.width / 2, y: 6 } });
}

/** 五欄號碼卡都在鬥士卡正上方，號碼卡、鬥士卡同寬同高（±1px）。回傳量到的尺寸。 */
async function expectNumberCardsAboveFighters(page: Page, tag: string): Promise<string> {
  const sizes: string[] = [];
  for (let i = 0; i < 5; i++) {
    const col = page.getByTestId(`fighter-${i}`);
    const num = (await col.locator('.card.number').boundingBox())!;
    const fig = (await col.locator('.card.fighter').boundingBox())!;
    await expect(col.locator('.card.number')).toContainText(String(i + 1));
    expect(num.y + num.height, `${tag} ${i + 1} 號卡下緣 ≤ 鬥士卡上緣`).toBeLessThanOrEqual(fig.y + 1);
    // 戰場有透視傾斜，外接框會偏移；尺寸與中線量版面位置（offset*）。
    const layout = (sel: string) => col.locator(sel).evaluate((el: HTMLElement) => {
      let x = el.offsetLeft;
      for (let p = el.offsetParent as HTMLElement | null; p; p = p.offsetParent as HTMLElement | null) x += p.offsetLeft;
      return [el.offsetWidth, el.offsetHeight, x + el.offsetWidth / 2];
    });
    const [nw, nh, nc] = await layout('.card.number');
    const [fw, fh, fc] = await layout('.card.fighter');
    expect([nw, nh], `${tag} ${i + 1} 號卡與鬥士卡同寬同高`).toEqual([fw, fh]);
    expect(Math.abs(nc - fc), `${tag} ${i + 1} 號中線對齊`).toBeLessThanOrEqual(1);
    sizes.push(`${nw}×${nh}`);
  }
  return `${tag}：號碼卡與鬥士卡 ${[...new Set(sizes)].join('、')}px`;
}

test.describe.configure({ timeout: 600_000 });

test('尊上原始需求：電腦陪玩、手牌上限 8、下注只公開數量、號碼卡對齊鬥士、多張咒語與玩家施法區', async ({ browser }) => {
  const note = (description: string) => test.info().annotations.push({ type: 'note', description });
  const host = await openPlayer(browser, '/', '甲玩家');
  const url = await createRoom(host.page);
  const guest = await openPlayer(browser, url, '乙玩家');
  const humans: Player[] = [host, guest];
  for (const p of humans) await sit(p);

  // 需求 1：電腦陪玩。房主補兩位電腦，電腦自動準備。
  await host.page.getByTestId('add-bot').click();
  await host.page.getByTestId('add-bot').click();
  for (const i of [2, 3]) await expect(host.page.getByTestId(`lobby-seat-${i}`)).toContainText('已準備');
  for (const p of humans) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await host.page.screenshot({ path: SHOT('01-ai-lobby') });
  await host.page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of humans) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }

  // 需求 4：號碼卡 1–5 在鬥士上方、同尺寸（1440 與 390 兩種寬度）。
  note(await expectNumberCardsAboveFighters(host.page, '1440×960'));
  await host.page.screenshot({ path: SHOT('02-number-cards-1440') });

  // 需求 3：下注只公開數量。甲押兩隻、乙押一隻；電腦由伺服器下注。
  const picks = new Map<Player, number[]>([
    [host, [1, 3]],
    [guest, [2]],
  ]);
  const betDeadline = Date.now() + 60_000;
  while ((await host.page.locator('main.table').getAttribute('data-phase')) === 'betting') {
    if (Date.now() > betDeadline) throw new Error('下注階段沒有結束');
    for (const p of humans) {
      if (!(await canBet(p.page))) continue;
      const label = picks.get(p)!.map((n) => `#${n}`).join(' ');
      for (const n of picks.get(p)!) await p.page.getByTestId(`number-${n}`).click();
      await expect(p.page.getByTestId('bet-picks')).toHaveText(label);
      await p.page.getByRole('button', { name: '確認下注' }).click();
      // 最後一位確認後直接進施法，等待下注的提示行不會出現；兩種畫面都含「你押了」。
      await expect(p.page.getByText(`你押了 ${label}`)).toBeVisible();
      if ((await host.page.locator('main.table').getAttribute('data-phase')) === 'betting') {
        await p.page.screenshot({ path: SHOT(`03-bet-${p === host ? 'self' : 'self-guest'}`) });
      }
    }
    await host.page.waitForTimeout(150);
  }
  for (const viewer of humans) {
    const other = humans.find((q) => q !== viewer)!;
    await expect(viewer.page.getByTestId(`betcount-${other.seat}`)).toHaveText(`${picks.get(other)!.length} 個`);
    for (const s of [0, 1, 2, 3].filter((s) => s !== viewer.seat)) {
      await expect(viewer.page.getByTestId(`betcount-${s}`)).toHaveText(/\d 個/);
    }
    // 自己押的欄有 my-bet 標記，別人押的欄沒有。
    const marked = await viewer.page.locator('.fighter-col.my-bet').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    expect(marked.sort()).toEqual(picks.get(viewer)!.map((n) => `fighter-${n - 1}`).sort());
    // 收到的狀態裡其他座位只有 betCount，沒有押注號碼。
    for (const v of stateViews(viewer)) {
      for (const s of v.seats as Array<Record<string, unknown> | null>) {
        if (s) expect(Object.keys(s)).not.toContain('bet');
      }
    }
  }
  await guest.page.screenshot({ path: SHOT('04-bet-opponent-view') });
  note(`下注：甲押 ${picks.get(host)!.length} 隻、乙押 ${picks.get(guest)!.length} 隻；對方畫面只顯示數量，押注欄標記只出現在自己押的欄`);

  // 需求 5：同一鬥士多張咒語、對玩家施法。需求 2：全程手牌 ≤ 8。
  const done = { multi: 0, player: false, botCue: false, refresh8: false };
  let maxHand = 0;
  const deadline = Date.now() + GAME_BUDGET;
  while (Date.now() < deadline) {
    if (await host.page.getByTestId('ranking').isVisible()) break;
    if (!done.botCue && (await host.page.locator('[data-testid^="thinking-"],[data-testid^="dragging-"]').count()) > 0) {
      await host.page.screenshot({ path: SHOT('05-ai-thinking') });
      done.botCue = true;
    }
    for (const p of humans) {
      const page = p.page;
      const hand = await page.getByTestId('hand-card').count();
      maxHand = Math.max(maxHand, hand);
      expect(hand, `${p.name} 手牌數`).toBeLessThanOrEqual(HAND_LIMIT);
      if (await canBet(page)) {
        await page.getByTestId(`number-${(p.seat % 5) + 1}`).click();
        await page.getByRole('button', { name: '確認下注' }).click();
        await expect(page.getByText('輪到你下注')).toHaveCount(0);
      } else if (await canCast(page)) {
        await castTurn(p);
      } else if (await page.getByTestId('confirm-refresh').isVisible()) {
        await closeResult(page);
        await page.getByTestId('confirm-refresh').click();
        await expect(page.getByTestId('confirm-refresh')).toHaveCount(0);
        const after = await page.getByTestId('hand-card').count();
        maxHand = Math.max(maxHand, after);
        if (!done.refresh8 && p === host && after === HAND_LIMIT) {
          await page.screenshot({ path: SHOT('08-hand-limit') });
          done.refresh8 = true;
        }
      }
    }
    await host.page.waitForTimeout(150);
  }
  await expect(host.page.getByTestId('ranking')).toBeVisible();

  // 狀態訊息逐筆檢查：每位玩家手牌數都 ≤ 8。
  let views = 0;
  for (const p of humans) {
    for (const v of stateViews(p)) {
      for (const s of v.seats as Array<{ handCount: number } | null>) if (s) expect(s.handCount).toBeLessThanOrEqual(HAND_LIMIT);
      expect((v.myHand as unknown[]).length).toBeLessThanOrEqual(HAND_LIMIT);
      views += 1;
    }
  }
  note(`手牌：${views} 筆狀態訊息裡所有座位手牌數皆 ≤ ${HAND_LIMIT}，畫面上看到的最大手牌數 ${maxHand}`);
  expect(done.multi, '同一鬥士放兩張咒語').toBeGreaterThanOrEqual(2);
  if (!done.player) note('本局兩位真人都沒抽到可施放的玩家咒語，玩家施法區沿用既有 e2e/phases.e2e.ts 截圖');
  if (!done.botCue) note('本局沒有截到電腦思考提示');
  await expect(host.page.locator('[data-testid="ranking"] li')).toHaveCount(4);
  await host.page.screenshot({ path: SHOT('09-ranking') });

  // 390 寬再量一次號碼卡：結算框關掉後看牌桌。
  await guest.page.setViewportSize({ width: 390, height: 844 });
  const viewTable = guest.page.getByRole('button', { name: '查看牌桌' });
  if (await viewTable.isVisible()) await viewTable.click();
  note(await expectNumberCardsAboveFighters(guest.page, '390×844'));
  await guest.page.evaluate(() => window.scrollTo(0, 0));
  await guest.page.screenshot({ path: SHOT('10-number-cards-390') });
  for (const p of humans) await p.ctx.close();

  /** 先把兩張咒語放到 1 號鬥士，再對另一位真人施放玩家咒語，其餘 PASS。 */
  async function castTurn(p: Player): Promise<void> {
    const cards = p.page.getByTestId('hand-card');
    const defs = await handDefs(p.page);
    const before = defs.length;
    const fighterIdx = defs.findIndex((d) => castableOn(p, d, 'fighter'));
    const playerIdx = defs.findIndex((d) => castableOn(p, d, 'player'));
    if (done.multi < 2 && fighterIdx >= 0) {
      const placed = host.page.getByTestId('fighter-0').locator('.card.placed');
      const placedBefore = await placed.count();
      await cards.nth(fighterIdx).click();
      await pickZone(p.page, 'fighter-0');
      await expect(p.page.getByTestId('cast-target')).toHaveText('1 號鬥士');
      await p.page.getByTestId('confirm-cast').click();
      await expect(cards).toHaveCount(before - 1);
      await expect(placed).toHaveCount(placedBefore + 1);
      done.multi += 1;
      if (done.multi === 2) {
        await host.page.screenshot({ path: SHOT('06-multi-spell') });
        note(`1 號鬥士上有 ${await placed.count()} 張咒語`);
      }
      return;
    }
    if (!done.player && playerIdx >= 0) {
      const foe = humans.find((q) => q !== p)!;
      const placed = foe.page.getByTestId(`seat-${foe.seat}`).locator('.card.placed');
      const placedBefore = await placed.count();
      await cards.nth(playerIdx).click();
      await p.page.getByTestId(`seat-${foe.seat}`).click();
      await expect(p.page.getByTestId('cast-target')).toHaveText(`玩家 ${foe.name}`);
      await p.page.getByTestId('confirm-cast').click();
      await expect(cards).toHaveCount(before - 1);
      await expect(placed).toHaveCount(placedBefore + 1);
      await foe.page.screenshot({ path: SHOT('07-player-spell') });
      note(`${p.name} 把 ${defs[playerIdx]} 施放到 ${foe.name} 的玩家咒語區`);
      done.player = true;
      return;
    }
    await p.page.getByTestId('pass').click();
    await expect(p.page.getByTestId('pass')).toHaveCount(0);
  }
});
