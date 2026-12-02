import { expect, test, type Page } from '@playwright/test';
import { getSpell } from '../src/shared/cards';
import { canBet, canCast, castableOn, createRoom, mySeat, openPlayer, playToEnd, SHOTS, sit, stateViews, whoseTurn, type Player } from './helpers';

const NAMES3 = ['甲真人', '乙真人', '丙真人'];

function handDefs(page: Page): Promise<string[]> {
  return page.getByTestId('hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
}

/** 點區域上緣正中，避開區域內的正面咒語，讓目標落在區域本身；戰場有透視傾斜，外接框的角落不在區域內。 */
async function pickZone(page: Page, testId: string): Promise<void> {
  const zone = page.getByTestId(testId);
  const box = (await zone.boundingBox())!;
  await zone.click({ position: { x: box.width / 2, y: 6 } });
}

test.describe.configure({ timeout: 300_000 });

test('三位真人：窺視只有本人看得到、同一鬥士多張咒語、裁判目標、PASS 翻牌、三場結束', async ({ browser }) => {
  const host = await openPlayer(browser, '/', NAMES3[0]);
  const url = await createRoom(host.page);
  const players: Player[] = [host, await openPlayer(browser, url, NAMES3[1]), await openPlayer(browser, url, NAMES3[2])];
  for (const p of players) await sit(p);
  for (const p of players) await p.page.getByRole('button', { name: '我準備好了' }).click();
  await host.page.getByRole('button', { name: '開始遊戲' }).click();
  for (const p of players) {
    await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'betting');
    p.seat = await mySeat(p.page);
  }

  // 每人押不同數量的號碼，確認後其他人只看到數量。
  for (let i = 0; i < players.length; i++) {
    const p = await whoseTurn(players, canBet);
    const picks = Array.from({ length: (p.seat % 3) + 1 }, (_, k) => k + 1);
    for (const n of picks) await p.page.getByTestId(`number-${n}`).click();
    await p.page.getByRole('button', { name: '確認下注' }).click();
    for (const q of players) await expect(q.page.getByTestId(`betcount-${p.seat}`)).toHaveText(`${picks.length} 個`);
  }
  for (const p of players) await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'casting');

  const done = { peek: false, multi: 0, judge: false };
  const hidden: string[] = [];
  while (!(await host.page.getByTestId('round-result').isVisible())) {
    const p = await whoseTurn(players, async (page) => (await canCast(page)) || (await page.getByTestId('round-result').isVisible()));
    if (await p.page.getByTestId('round-result').isVisible()) break;
    const cards = p.page.getByTestId('hand-card');
    const defs = await handDefs(p.page);
    const before = defs.length;

    const fighterIdxs = defs.flatMap((d, i) => (castableOn(p, d, 'fighter') ? [i] : []));
    const enchantIdx = fighterIdxs.find((i) => getSpell(defs[i]).type === 'enchant');
    const fighterIdx = enchantIdx ?? fighterIdxs[0] ?? -1;
    const judgeIdx = defs.findIndex((d) => castableOn(p, d, 'judge'));
    if (done.multi < 2 && fighterIdx >= 0) {
      if (getSpell(defs[fighterIdx]).type === 'enchant') hidden.push(getSpell(defs[fighterIdx]).name);
      const placed = host.page.getByTestId('fighter-0').locator('.card.placed');
      const placedBefore = await placed.count();
      await cards.nth(fighterIdx).click();
      await pickZone(p.page, 'fighter-0');
      await expect(p.page.getByTestId('cast-target')).toHaveText('1 號鬥士');
      await p.page.getByTestId('confirm-cast').click();
      await expect(cards).toHaveCount(before - 1);
      await expect(placed).toHaveCount(placedBefore + 1);
      done.multi += 1;
      if (done.multi === 2) await host.page.screenshot({ path: `${SHOTS}/three-multi.png` });
      continue;
    }
    if (done.multi === 2 && !done.peek) {
      const peekBtn = p.page.getByTestId('peek');
      await peekBtn.click();
      await expect(peekBtn).toHaveAttribute('aria-pressed', 'true');
      await cards.nth(0).click();
      await expect(p.page.getByTestId('confirm-peek')).toBeVisible();
      await p.page.getByTestId('number-1').click();
      await p.page.getByTestId('confirm-peek').click();
      await expect(cards).toHaveCount(before - 1);
      const peek = p.page.getByTestId('peek-0');
      await expect(peek).toContainText('你窺視過：');
      if (hidden.length > 0) for (const name of hidden) await expect(peek).toContainText(name);
      else await expect(peek).toContainText('沒有覆蓋牌');
      for (const q of players.filter((x) => x !== p)) {
        await expect(q.page.getByTestId(`handcount-${p.seat}`)).toHaveText(String(before - 1));
        await expect(q.page.getByTestId('peek-0')).toHaveCount(0);
        for (const v of stateViews(q)) expect(v.myPeeks ?? []).toEqual([]);
      }
      await p.page.screenshot({ path: `${SHOTS}/three-peek.png` });
      done.peek = true;
      continue;
    }
    if (!done.judge && judgeIdx >= 0) {
      const placed = host.page.getByTestId('judge').locator('.card.placed');
      const placedBefore = await placed.count();
      await cards.nth(judgeIdx).click();
      await pickZone(p.page, 'judge');
      await expect(p.page.getByTestId('cast-target')).toContainText('裁判');
      await p.page.getByTestId('confirm-cast').click();
      await expect(cards).toHaveCount(before - 1);
      if (defs[judgeIdx] !== 'gate') await expect(placed).toHaveCount(placedBefore + 1);
      done.judge = true;
      continue;
    }
    await p.page.getByTestId('pass').click();
    await expect(p.page.getByTestId('pass')).toHaveCount(0);
    // 最後一人 PASS 後直接翻牌，PASS 標籤只在施法階段顯示。
    for (const q of players) {
      await expect(q.page.getByTestId(`seat-${p.seat}`).getByText('PASS', { exact: true }).or(q.page.getByTestId('round-result'))).toBeVisible();
    }
  }

  expect(done.multi).toBe(2);
  expect(done.peek).toBe(true);
  // 施放者手上沒有可合法施放的賦予咒語時（例如裁判「坦率仲裁」禁止賦予），本局沒有覆蓋牌，窺視結果已在上方驗為「沒有覆蓋牌」。
  if (hidden.length === 0) test.info().annotations.push({ type: 'note', description: '本局施放者沒有可合法施放的賦予咒語，未測覆蓋牌內容' });
  if (!done.judge) test.info().annotations.push({ type: 'note', description: '本局沒有人抽到可施放到裁判的咒語，未測裁判目標' });
  for (const p of players) await expect(p.page.getByTestId('round-result')).toBeVisible();
  // 翻牌後覆蓋牌全部公開：最新狀態裡鬥士咒語不再有 faceDown。
  const last = stateViews(host).at(-1) as { fighters: Array<{ spells: Array<{ faceDown?: boolean }> }> };
  expect(last.fighters.flatMap((f) => f.spells).filter((s) => s.faceDown)).toEqual([]);
  await host.page.screenshot({ path: `${SHOTS}/three-reveal.png`, fullPage: true });

  await playToEnd(players, 200_000);
  for (const p of players) await expect(p.page.locator('[data-testid="ranking"] li')).toHaveCount(3);
  await host.page.screenshot({ path: `${SHOTS}/three-ranking.png`, fullPage: true });
});
