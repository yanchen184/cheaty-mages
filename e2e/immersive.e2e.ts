import { expect, test, type Locator, type Page } from '@playwright/test';
import { getSpell, SPELLS } from '../src/shared/cards';
import { HAND_LIMIT } from '../src/shared/types';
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

/** 元素中心點實際點到的是不是它自己（沒被其他牌或托盤蓋住）。 */
/** 元素中心點最上層是自己時回傳 null，否則回傳蓋住它的元素描述。 */
function coveredBy(l: Locator): Promise<string | null> {
  return l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (hit && (hit === el || el.contains(hit))) return null;
    if (!hit) return 'nothing';
    const hr = hit.getBoundingClientRect();
    return `<${hit.tagName.toLowerCase()} class="${hit.className}"> at y=${Math.round(hr.y)} h=${Math.round(hr.height)}; self y=${Math.round(r.y)} h=${Math.round(r.height)}`;
  });
}

const clipped = (l: Locator) =>
  l.evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);

/**
 * 手機上 1 號鬥士的密集咒語堆：每張正面牌的牌名完整可見；所有咒語名稱放進同一張牌都不被截斷；
 * 每張牌的「i」都點得到並開出完整名稱與效果；別人的覆蓋牌只看到「覆蓋的咒語」。
 */
async function checkMobileStack(p: Player): Promise<number> {
  const page = p.page;
  const slots = page.getByTestId('fighter-0').locator('.spell-stack > .placed-slot');
  const n = await slots.count();
  const dialog = page.getByTestId('card-detail');
  let shotTaken = false;
  if (n > 0) {
    await slots.last().getByTestId('card-info').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${PREFIX}-stack-390.png` });
  }
  for (let i = 0; i < n; i++) {
    const slot = slots.nth(i);
    const info = slot.getByTestId('card-info');
    // 與鍵盤聚焦相同的捲動方式：依 scroll-padding 停在頂欄與托盤之間。
    await info.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    const hidden = (await slot.locator('.card.back').count()) > 0;
    if (!hidden) {
      const name = slot.locator('.card-name');
      expect(await clipped(name), `第 ${i + 1} 張牌名被截斷`).toBe(false);
      expect(await coveredBy(name), `第 ${i + 1} 張牌名被蓋住`).toBeNull();
    } else {
      expect(await slot.evaluate((el) => el.outerHTML)).not.toContain('/art/spells/');
      await expect(info).not.toHaveAttribute('data-def', /.*/);
    }
    expect(await coveredBy(info), `第 ${i + 1} 張的「i」被蓋住`).toBeNull();
    await info.tap();
    await expect(dialog).toBeVisible();
    if (hidden) {
      await expect(dialog.getByRole('heading')).toHaveText('覆蓋的咒語');
      expect(await dialog.evaluate((el) => el.outerHTML)).not.toContain('/art/spells/');
    } else {
      const spell = getSpell((await info.getAttribute('data-def'))!);
      await expect(dialog.getByRole('heading')).toHaveText(spell.name);
      await expect(dialog.getByTestId('card-detail-text')).toHaveText(spell.text);
      expect(await clipped(dialog.getByTestId('card-detail-text'))).toBe(false);
      await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      if (!shotTaken) await page.screenshot({ path: `${SHOTS}/${PREFIX}-stack-detail-390.png` });
      shotTaken = true;
    }
    await dialog.getByRole('button', { name: '關閉' }).tap();
    await expect(dialog).toHaveCount(0);
  }
  // 所有咒語的名稱放進堆裡最上面那張正面牌，量是否截斷。
  const face = page.getByTestId('fighter-0').locator('.spell-stack .card.placed:not(.back) .card-name').last();
  if ((await face.count()) > 0) {
    const cut = await face.evaluate((el, names) => {
      const original = el.textContent;
      const bad = names.filter((name) => {
        el.textContent = name;
        return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
      });
      el.textContent = original;
      return bad;
    }, SPELLS.map((s) => s.name));
    expect(cut, '放不下的咒語名稱').toEqual([]);
  }
  return n;
}

/** 桌面以鍵盤打開咒語堆最底下（最舊）那張的詳情，再以 Esc 關閉並回到原按鈕。 */
async function checkKeyboardOldest(p: Player): Promise<void> {
  const page = p.page;
  const info = page.getByTestId('fighter-0').locator('.spell-stack > .placed-slot').first().getByTestId('card-info');
  await info.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('card-detail');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '關閉' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(info).toBeFocused();
}

/**
 * 手機第一屏（捲動在頂端）：五欄號碼卡、鬥士卡與魔力列都在底部托盤上方且沒被蓋住，
 * 行動面板與手牌在視窗內。回傳量到的數值供報告註記。
 */
async function expectMobileFirstView(page: Page, tag: string): Promise<string> {
  const vh = page.viewportSize()!.height;
  await page.evaluate(() => window.scrollTo(0, 0));
  const trayTop = (await page.locator('.me-tray').boundingBox())!.y;
  let lowest = 0;
  for (let i = 0; i < 5; i++) {
    const col = page.getByTestId(`fighter-${i}`);
    for (const part of [col.locator('.card.number'), col.locator('.card.fighter'), col.locator('.mana-line')]) {
      const box = (await part.boundingBox())!;
      lowest = Math.max(lowest, box.y + box.height);
      expect(box.y + box.height, `${tag} ${i + 1} 號欄下緣 vs 托盤上緣 ${trayTop}`).toBeLessThanOrEqual(trayTop);
      expect(await coveredBy(part), `${tag} ${i + 1} 號欄被蓋住`).toBeNull();
    }
  }
  const bottoms = await page.locator('[data-testid=action], .me-tray .hand-slot:first-child .hand-card').evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().bottom),
  );
  for (const b of bottoms) expect(b, `${tag} 行動面板與手牌在視窗內`).toBeLessThanOrEqual(vh);
  return `${tag}：鬥士欄最低 ${Math.round(lowest)}px，托盤上緣 ${Math.round(trayTop)}px`;
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** 不捲動就看得到整副手牌與行動面板；扇形外側牌有旋轉，量的是旋轉後的外接框。 */
async function expectHandInViewport(page: Page): Promise<void> {
  const vw = page.viewportSize()!;
  await page.evaluate(() => window.scrollTo(0, 0));
  const hand = page.getByTestId('hand');
  await hand.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  const bottoms = await page.locator('.hand-card, [data-testid=action]').evaluateAll((els) =>
    els.map((e) => Math.ceil(e.getBoundingClientRect().bottom)),
  );
  const n = await page.getByTestId('hand-card').count();
  expect(Math.max(...bottoms), `${vw.width}×${vw.height} 手牌 ${n} 張，手牌與行動面板下緣 ${bottoms.join(',')}`).toBeLessThanOrEqual(
    vw.height,
  );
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
    // 桌邊裝飾只有這四件，不含杯具或飲品。
    const decorFiles = await page
      .locator('img.decor')
      .evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).src.split('/').pop()).sort());
    expect(decorFiles).toEqual(['candles.webp', 'coins.webp', 'flowers.webp', 'orrery.webp']);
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
  }
  // 每欄由上而下：號碼卡、鬥士卡。
  for (let i = 0; i < 5; i++) {
    const col = page.getByTestId(`fighter-${i}`);
    const num = (await col.locator('.card.number').boundingBox())!;
    const fighter = (await col.locator('.card.fighter').boundingBox())!;
    expect(num.y + num.height).toBeLessThanOrEqual(fighter.y + 1);
  }
  if (vw.width >= 1080) {
    await expectHandInViewport(page);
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
  // 開局手牌是上限 8 張，扇形最寬、外側牌最低。
  for (const p of players) {
    if (p.page.viewportSize()!.width < 1080) continue;
    await expect(p.page.getByTestId('hand-card')).toHaveCount(HAND_LIMIT);
    if (!SHOTS_ONLY) await expectHandInViewport(p.page);
  }

  const firstView: string[] = [];
  // 下注：前兩位分別單押、雙押，之後截圖其中一位尚未輪到的玩家。
  for (let k = 0; k < 4; k++) {
    const p = await whoseTurn(players, canBet);
    const picks = k === 1 ? [p.seat % 5, (p.seat + 1) % 5] : [p.seat % 5];
    if (p === players[3] && !SHOTS_ONLY) firstView.push(await expectMobileFirstView(p.page, '下注輪到手機'));
    for (const n of picks) await p.page.getByTestId(`number-${n + 1}`).click();
    if (k === 2) for (const q of players) await shot(q, `betting-${q.page.viewportSize()!.width}`);
    await p.page.getByRole('button', { name: '確認下注' }).click();
    await expect(p.page.getByText('輪到你下注')).toHaveCount(0);
  }
  for (const p of players) await expect(p.page.locator('main.table')).toHaveAttribute('data-phase', 'casting');

  // 施法：兩輪，每人施放一張鬥士或玩家目標的咒語。
  for (let k = 0; k < 8; k++) {
    const p = await whoseTurn(players, canCast);
    if (p === players[3] && !SHOTS_ONLY) firstView.push(await expectMobileFirstView(p.page, `施法第 ${k + 1} 手輪到手機`));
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
  if (!SHOTS_ONLY) {
    const n = await checkMobileStack(mobile);
    expect(n, '1 號鬥士咒語堆張數').toBeGreaterThanOrEqual(3);
    test.info().annotations.push({ type: 'note', description: `手機驗證 1 號鬥士咒語堆 ${n} 張` });
    await checkKeyboardOldest(players[0]);
    firstView.push(await expectMobileFirstView(mobile.page, '施法八手後'));
    for (const d of firstView) test.info().annotations.push({ type: 'first-view', description: d });
  }
  await mobile.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await mobile.page.screenshot({ path: `${SHOTS}/${PREFIX}-casting-390-bottom.png` });

  await playToEnd(players, 240_000);
  for (const p of players) await expect(p.page.getByTestId('ranking')).toBeVisible();
  await shot(players[0], 'ranking-1440');
  for (const p of players) await p.ctx.close();
});
