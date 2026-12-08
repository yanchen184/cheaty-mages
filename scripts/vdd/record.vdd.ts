import { test, expect, chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { castableOn, type Player } from '../../e2e/helpers';
import { getSpell } from '../../src/shared/cards';

/**
 * 正式環境錄影：兩位真人從 game.yanchen.app 大廳登入，加一台電腦玩家，打完三場到排名。
 * 環境變數：VDD_ACCOUNTS（帳號檔，只拿來登入）、VDD_OUT（輸出資料夾）、VDD_MODE（acceptance｜promo）。
 * 輸出：<VDD_OUT>/A-*.webm、B-*.webm、events.json（動作時間軸，毫秒為牆鐘時間）。
 */

const LOBBY = 'https://game.yanchen.app';
const GAME = 'https://ws.yanchen.app/';
const MODE = process.env.VDD_MODE === 'promo' ? 'promo' : 'acceptance';
const OUT = path.resolve(process.env.VDD_OUT ?? 'vdd-out/run');
const LABEL = { A: '玩家甲', B: '玩家乙' } as const;
type Who = keyof typeof LABEL;

interface Account {
  name: string;
  email: string;
  password: string;
}

interface VddEvent {
  t: number;
  who: Who | 'both';
  kind: 'caption' | 'action' | 'mark';
  text: string;
  leak?: boolean;
}

interface Actor extends Player {
  who: Who;
  lobby: Page;
  bet: number;
}

const events: VddEvent[] = [];
const pageStarts: Array<{ who: Who; role: string; t: number; page: Page }> = [];
let secrets: string[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function emit(who: Who | 'both', kind: VddEvent['kind'], text: string, leak?: boolean): void {
  events.push({ t: Date.now(), who, kind, text, ...(leak === undefined ? {} : { leak }) });
}

const caption = (who: Who | 'both', text: string) => emit(who, 'caption', text);

/** 錄影期間把帳號名稱與 email 換成代稱，email 輸入框文字改為透明。 */
function maskScript(arg: { pairs: Array<[string, string]> }): void {
  const pairs = arg.pairs.filter(([k]) => k.length > 0);
  const fix = (s: string) => pairs.reduce((acc, [k, v]) => acc.split(k).join(v), s);
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      const v = n.nodeValue ?? '';
      const f = fix(v);
      if (f !== v) n.nodeValue = f;
      return;
    }
    if (n instanceof Element) {
      for (const a of ['title', 'placeholder', 'aria-label']) {
        const v = n.getAttribute(a);
        if (v !== null && fix(v) !== v) n.setAttribute(a, fix(v));
      }
      n.childNodes.forEach(walk);
    }
  };
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'characterData' || m.type === 'attributes') walk(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'placeholder', 'aria-label'] });
  const css = 'input[type=email],input[type=password]{color:transparent!important;caret-color:transparent!important;text-shadow:0 0 9px rgba(120,120,120,.9)!important}';
  const addStyle = () => {
    const s = document.createElement('style');
    s.textContent = css;
    (document.head ?? document.documentElement).appendChild(s);
  };
  if (document.documentElement) addStyle();
  else document.addEventListener('DOMContentLoaded', addStyle);
}

/** 假游標：紅點移到目標、點擊時漣漪。 */
function cursorScript(): void {
  const install = () => {
    if (document.getElementById('__vdd_cursor')) return;
    const st = document.createElement('style');
    st.textContent = `#__vdd_cursor{position:fixed;top:0;left:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(255,64,96,.85);border:3px solid #fff;box-shadow:0 2px 10px rgba(0,0,0,.5);z-index:2147483647;pointer-events:none;transition:transform var(--d,450ms) cubic-bezier(.25,.8,.3,1);transform:translate(-60px,-60px)}
#__vdd_ripple{position:fixed;top:0;left:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:4px solid rgba(255,64,96,.95);z-index:2147483646;pointer-events:none;opacity:0}
@keyframes __vdd_ping{0%{transform:var(--p) scale(1);opacity:.95}100%{transform:var(--p) scale(3.2);opacity:0}}`;
    document.head.appendChild(st);
    const dot = document.createElement('div');
    dot.id = '__vdd_cursor';
    const rip = document.createElement('div');
    rip.id = '__vdd_ripple';
    document.body.append(dot, rip);
    const w = window as unknown as { __vdd: unknown; __vddPos?: [number, number] };
    if (w.__vddPos) {
      dot.style.transition = 'none';
      dot.style.transform = `translate(${w.__vddPos[0]}px,${w.__vddPos[1]}px)`;
      void dot.offsetWidth;
      dot.style.transition = '';
    }
    w.__vdd = {
      move(x: number, y: number, d: number) {
        w.__vddPos = [x, y];
        dot.style.setProperty('--d', `${d}ms`);
        dot.style.transform = `translate(${x}px,${y}px)`;
      },
      click(x: number, y: number) {
        rip.style.setProperty('--p', `translate(${x}px,${y}px)`);
        rip.style.animation = 'none';
        void rip.offsetWidth;
        rip.style.animation = '__vdd_ping 600ms ease-out';
      },
    };
  };
  const tick = () => {
    if (document.body) install();
  };
  document.addEventListener('DOMContentLoaded', tick);
  setInterval(tick, 300);
}

/** 頁面文字、輸入框與標題是否含帳號名稱或 email（只回傳布林，不回傳內容）。 */
async function leaks(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;
  const text = await page
    .evaluate(() => {
      const inputs = [...document.querySelectorAll('input')].map((i) => i.value).join('\n');
      return `${document.title}\n${document.body?.innerText ?? ''}\n${inputs}`;
    })
    .catch(() => '');
  return secrets.some((s) => text.includes(s));
}

async function act(a: Actor, page: Page, text: string): Promise<void> {
  emit(a.who, 'action', text, await leaks(page));
}

/** 游標移到目標中心、漣漪、再真的點下去；目標必須在可視範圍內。 */
async function tap(page: Page, loc: Locator, position?: { x: number; y: number }): Promise<void> {
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  if (!box) throw new Error('點擊目標沒有外框');
  const vp = page.viewportSize()!;
  const x = Math.round(box.x + (position?.x ?? box.width / 2));
  const y = Math.round(box.y + (position?.y ?? box.height / 2));
  if (x < 0 || y < 0 || x > vp.width || y > vp.height) throw new Error(`點擊點 (${x},${y}) 不在畫面內`);
  await page.evaluate(([px, py]) => (window as unknown as { __vdd?: { move(x: number, y: number, d: number): void } }).__vdd?.move(px, py, 450), [x, y]);
  await sleep(560);
  await page.evaluate(([px, py]) => (window as unknown as { __vdd?: { click(x: number, y: number): void } }).__vdd?.click(px, py), [x, y]);
  await loc.click(position ? { position } : undefined);
  await sleep(350);
}

async function typeSlow(page: Page, loc: Locator, text: string): Promise<void> {
  await tap(page, loc);
  await loc.pressSequentially(text, { delay: 35 });
}

async function lobbyNames(browser: Browser, accs: Account[]): Promise<string[]> {
  const names: string[] = [];
  for (const acc of accs) {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(`${LOBBY}/login.html?return=%2F`);
    await p.locator('form:visible input[type=email]').fill(acc.email);
    await p.locator('form:visible input[type=password]').fill(acc.password);
    await p.locator('form:visible button[type=submit]').click();
    await p.waitForURL((u) => u.href.startsWith(LOBBY) && !u.pathname.includes('login'));
    await p.waitForLoadState('load');
    const n = await p.evaluate(async (origin) => {
      const sdk = (await import(`${origin}/sdk/yc-game-auth.js`)) as { session(): Promise<{ user: { name: string } | null }> };
      return (await sdk.session()).user?.name ?? '';
    }, LOBBY);
    names.push(n);
    await ctx.close();
  }
  return names;
}

async function newActor(browser: Browser, who: Who, pairs: Array<[string, string]>): Promise<{ ctx: BrowserContext; lobby: Page }> {
  const promo = MODE === 'promo' && who === 'A';
  const viewport = promo ? { width: 1280, height: 720 } : { width: 768, height: 755 };
  const ctx = await browser.newContext({
    viewport,
    recordVideo: { dir: path.join(OUT, who), size: viewport },
    locale: 'zh-TW',
  });
  await ctx.addInitScript(maskScript, { pairs });
  await ctx.addInitScript(cursorScript);
  ctx.on('page', (page) => pageStarts.push({ who, role: pageStarts.filter((s) => s.who === who).length === 0 ? 'lobby' : 'game', t: Date.now(), page }));
  const lobby = await ctx.newPage();
  return { ctx, lobby };
}

async function login(a: Actor, acc: Account): Promise<void> {
  const p = a.lobby;
  await p.goto(`${LOBBY}/login.html?return=%2F`);
  await expect(p.locator('form:visible input[type=email]')).toBeVisible();
  await act(a, p, '大廳登入頁');
  await sleep(900);
  await typeSlow(p, p.locator('form:visible input[type=email]'), acc.email);
  await typeSlow(p, p.locator('form:visible input[type=password]'), acc.password);
  await tap(p, p.locator('form:visible button[type=submit]'));
  await p.waitForURL(`${LOBBY}/**`);
  await p.waitForLoadState('networkidle');
  await act(a, p, '已登入大廳');
  await sleep(1500);
  const link = p.locator(`a[href="${GAME}"]`).first();
  await link.scrollIntoViewIfNeeded();
  await sleep(700);
  const popup = a.ctx.waitForEvent('page');
  await tap(p, link);
  a.page = await popup;
  a.page.on('websocket', (ws) => ws.on('framereceived', (f) => typeof f.payload === 'string' && a.frames.push(f.payload)));
  await expect(a.page.getByTestId('lobby-account')).toHaveAttribute('data-status', 'verified');
  await act(a, a.page, '詐賭巫師首頁：伺服器已驗證大廳帳號');
  await sleep(1200);
}

async function sitWithAccount(a: Actor): Promise<void> {
  await tap(a.page, a.page.getByTestId('join-with-account'));
  await expect(a.page.getByRole('button', { name: '我準備好了' })).toBeVisible();
  await act(a, a.page, '以大廳帳號入座');
  await sleep(700);
}

const canBet = (p: Page) => p.getByText('輪到你下注').isVisible();
const canCast = (p: Page) => p.getByTestId('pass').isVisible();

async function doBet(a: Actor, round: number): Promise<void> {
  const p = a.page;
  caption(a.who, `第 ${round} 場・${LABEL[a.who]}下注：押 ${a.bet + 1} 號鬥士`);
  await sleep(900);
  await tap(p, p.getByTestId(`number-${a.bet + 1}`));
  await sleep(500);
  await tap(p, p.getByRole('button', { name: '確認下注' }));
  await expect(p.getByText('輪到你下注')).toHaveCount(0);
  await act(a, p, `下注 #${a.bet + 1}`);
}

async function doCast(a: Actor, round: number, casted: Set<string>): Promise<void> {
  const p = a.page;
  const key = `${a.who}-${round}`;
  const cards = p.getByTestId('hand-card');
  const defs = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-def') ?? ''));
  const idx = casted.has(key) ? -1 : defs.findIndex((d) => castableOn(a, d, 'fighter'));
  if (idx >= 0) {
    const spell = getSpell(defs[idx]);
    caption(a.who, `${LABEL[a.who]}對 ${a.bet + 1} 號鬥士施放「${spell.name}」`);
    await sleep(700);
    await tap(p, cards.nth(idx));
    const zone = p.getByTestId(`fighter-${a.bet}`);
    const box = (await zone.boundingBox())!;
    await tap(p, zone, { x: box.width / 2, y: 8 });
    await expect(p.getByTestId('cast-target')).toHaveText(`${a.bet + 1} 號鬥士`);
    await sleep(500);
    await tap(p, p.getByTestId('confirm-cast'));
    await expect(cards).toHaveCount(defs.length - 1);
    casted.add(key);
    await act(a, p, `施放 ${spell.id}`);
    return;
  }
  caption(a.who, `${LABEL[a.who]}略過（PASS）`);
  await sleep(500);
  await tap(p, p.getByTestId('pass'));
  await expect(p.getByTestId('pass')).toHaveCount(0);
  await act(a, p, 'PASS');
}

async function doResultAndRefresh(a: Actor, round: number, seen: Set<string>): Promise<void> {
  const p = a.page;
  const close = p.getByTestId('result-close');
  if (await close.isVisible()) {
    caption('both', `第 ${round} 場結算：裁判判定、勝者與金幣`);
    await sleep(MODE === 'promo' ? 2500 : 3500);
    await tap(p, close);
    await expect(p.getByTestId('round-result')).toHaveCount(0);
  }
  caption(a.who, `${LABEL[a.who]}補牌，準備下一場`);
  await sleep(600);
  await tap(p, p.getByTestId('confirm-refresh'));
  await expect(p.getByTestId('confirm-refresh')).toHaveCount(0);
  seen.add(`${a.who}-${round}`);
  await act(a, p, `補牌 第${round}場`);
}

async function roundOf(p: Page): Promise<number> {
  const txt = (await p.getByTestId('table-status').innerText().catch(() => '')) ?? '';
  return Number(/第\s*(\d+)\s*\//.exec(txt)?.[1]) || 0;
}

async function play(actors: Actor[]): Promise<void> {
  const casted = new Set<string>();
  const refreshed = new Set<string>();
  let round = 1;
  let lastPhase = '';
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline) {
    const a0 = actors[0].page;
    if ((await a0.getByTestId('ranking').isVisible()) && (await actors[1].page.getByTestId('ranking').isVisible())) return;
    const phase = (await a0.locator('main.table').getAttribute('data-phase').catch(() => '')) ?? '';
    const r = await roundOf(a0);
    if (r) round = r;
    if (phase !== lastPhase) {
      emit('both', 'mark', `phase ${phase} round ${round}`);
      if (phase === 'casting') caption('both', `第 ${round} 場施法：輪流出牌或 PASS，覆蓋的咒語對手看不到`);
      lastPhase = phase;
    }
    let acted = false;
    for (const a of actors) {
      const p = a.page;
      if (await p.getByTestId('ranking').isVisible()) continue;
      if (await canBet(p)) await doBet(a, round);
      else if (await canCast(p)) await doCast(a, round, casted);
      else if ((await p.getByTestId('confirm-refresh').isVisible()) || (await p.getByTestId('result-close').isVisible() && !(await p.getByTestId('ranking').isVisible())))
        await doResultAndRefresh(a, round, refreshed);
      else continue;
      acted = true;
      break;
    }
    if (!acted) await sleep(200);
  }
  throw new Error('對局未在時限內結束');
}

test(`VDD 錄影（${MODE}）`, async () => {
  const file = process.env.VDD_ACCOUNTS;
  if (!file) throw new Error('缺少 VDD_ACCOUNTS');
  const accs = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<'a' | 'b', Account>;
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const sessionNames = await lobbyNames(browser, [accs.a, accs.b]);
  const nameOf = (i: number) => [accs.a, accs.b][i].name;
  const pairs: Array<[string, string]> = [];
  for (const [i, who] of (['A', 'B'] as Who[]).entries()) {
    for (const n of new Set([sessionNames[i], nameOf(i)])) if (n) pairs.push([n, LABEL[who]]);
    pairs.push([[accs.a, accs.b][i].email, '（email 已遮蔽）']);
  }
  pairs.sort((x, y) => y[0].length - x[0].length);
  secrets = pairs.map(([k]) => k).filter(Boolean);

  const mk = async (who: Who): Promise<Actor> => {
    const { ctx, lobby } = await newActor(browser, who, pairs);
    return { who, ctx, lobby, page: lobby, name: LABEL[who], seat: -1, frames: [], bet: who === 'A' ? 1 : 3 };
  };
  const A = await mk('A');
  const B = await mk('B');
  emit('both', 'mark', 'start');
  caption('both', '兩位玩家各自從遊戲王大廳登入');
  await Promise.all([login(A, accs.a), (async () => { await sleep(400); await login(B, accs.b); })()]);

  caption('A', '玩家甲建立房間，以大廳帳號入座');
  await tap(A.page, A.page.getByRole('button', { name: '建立房間' }));
  await A.page.waitForURL(/\/r\/[A-Z0-9]{6}/);
  const code = (await A.page.getByTestId('lobby-room-code').innerText()).trim();
  await act(A, A.page, '建立房間');
  await sitWithAccount(A);
  caption('A', '房主新增一位電腦玩家，湊成三人局');
  await tap(A.page, A.page.getByTestId('add-bot'));
  await expect(A.page.getByTestId('lobby-seat-1')).toContainText('電腦');
  await act(A, A.page, '新增電腦玩家');

  caption('B', `玩家乙輸入房號 ${code} 加入同一桌`);
  await typeSlow(B.page, B.page.locator('#code'), code);
  await tap(B.page, B.page.getByRole('button', { name: '加入', exact: true }));
  await B.page.waitForURL(/\/r\//);
  await act(B, B.page, '加入房間');
  await sitWithAccount(B);

  caption('both', '兩位真人按「我準備好了」，房主開始遊戲');
  await tap(B.page, B.page.getByRole('button', { name: '我準備好了' }));
  await tap(A.page, A.page.getByRole('button', { name: '我準備好了' }));
  const start = A.page.getByRole('button', { name: '開始遊戲' });
  await expect(start).toBeEnabled();
  await sleep(600);
  await tap(A.page, start);
  await expect(A.page.locator('main.table')).toBeVisible();
  await expect(B.page.locator('main.table')).toBeVisible();
  await act(A, A.page, '開始遊戲');
  await act(B, B.page, '開始遊戲');
  A.seat = Number((await A.page.locator('section.seat:has(.tag.me)').getAttribute('data-testid'))?.replace('seat-', ''));
  B.seat = Number((await B.page.locator('section.seat:has(.tag.me)').getAttribute('data-testid'))?.replace('seat-', ''));

  await play([A, B]);
  caption('both', '三場結束：每位玩家看到自己的最終排名');
  await act(A, A.page, '排名');
  await act(B, B.page, '排名');
  await A.page.getByTestId('ranking').scrollIntoViewIfNeeded();
  await B.page.getByTestId('ranking').scrollIntoViewIfNeeded();
  await sleep(6000);
  emit('both', 'mark', 'end');

  const videos: Array<{ who: Who; role: string; t: number; file: string }> = [];
  for (const s of pageStarts) {
    const v = s.page.video();
    await s.page.close();
    if (v) videos.push({ who: s.who, role: s.role, t: s.t, file: path.relative(OUT, await v.path()) });
  }
  await A.ctx.close();
  await B.ctx.close();
  await browser.close();

  const leakCount = events.filter((e) => e.leak).length;
  fs.writeFileSync(path.join(OUT, 'events.json'), JSON.stringify({ mode: MODE, room: code, videos, events, leakCount }, null, 2));
  const dump = fs.readFileSync(path.join(OUT, 'events.json'), 'utf8');
  expect(secrets.filter((s) => dump.includes(s)).length, 'events.json 不得含帳號字串').toBe(0);
  expect(leakCount, '畫面文字不得含帳號名稱或 email').toBe(0);
});
