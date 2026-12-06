// 大廳統一帳號 round-trip：大廳登入 → 進詐賭巫師 → 伺服器驗票入座 → 竄改票證被拒 → 登出。
// 用法：LOBBY=http://localhost:8787 GAME=http://localhost:8788 SHOT_DIR=docs/screenshots/lobby-sso node scripts/lobby-sso-roundtrip.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const LOBBY = process.env.LOBBY ?? 'http://localhost:8787';
const GAME = process.env.GAME ?? 'http://localhost:8788';
const SHOT_DIR = process.env.SHOT_DIR ?? 'docs/screenshots/lobby-sso';
mkdirSync(SHOT_DIR, { recursive: true });

const stamp = Date.now();
const account = { name: '尊上測試', email: `sso-${stamp}@example.test`, password: `pw-${stamp}-ok` };
const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'zh-TW' });
const page = await context.newPage();
const shot = (file) => page.screenshot({ path: join(SHOT_DIR, file) });
const status = () => page.getByTestId('lobby-account').getAttribute('data-status');
const waitStatus = (s) => page.waitForSelector(`[data-testid="lobby-account"][data-status="${s}"]`, { timeout: 15000 });

try {
  // 1. 訪客進遊戲
  await page.goto(GAME);
  await waitStatus('guest');
  await shot('01-game-guest.png');
  check('未登入時顯示訪客', (await status()) === 'guest', 'AccountBar data-status=guest');

  // 2. 從遊戲按「用大廳帳號登入」→ 大廳登入頁
  await page.getByRole('button', { name: '用大廳帳號登入' }).click();
  await page.waitForURL((u) => u.href.startsWith(`${LOBBY}/login`));
  check('登入鈕導向大廳', page.url().startsWith(`${LOBBY}/login`), page.url().replace(/return=.*/, 'return=…'));

  // 3. 在大廳註冊（本機 DO，非正式資料）
  await page.getByRole('tab', { name: '註冊' }).click();
  const form = page.locator('#form-register');
  await form.locator('input[name=name]').fill(account.name);
  await form.locator('input[name=email]').fill(account.email);
  await form.locator('input[name=password]').fill(account.password);
  await shot('02-lobby-register.png');
  await form.locator('button[type=submit]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForLoadState('networkidle');
  await shot('03-lobby-signed-in.png');
  const lobbySession = await page.evaluate(async (o) => (await fetch(`${o}/api/session`, { credentials: 'include' })).json(), LOBBY);
  check('大廳 session 已建立', lobbySession.user?.name === account.name, `user.name=${lobbySession.user?.name}`);

  // 4. 進遊戲：遊戲伺服器驗證大廳票證
  const meResponse = page.waitForResponse((r) => r.url() === `${GAME}/api/lobby/me`);
  await page.goto(GAME);
  const me = await (await meResponse).json();
  await waitStatus('verified');
  await shot('04-game-verified.png');
  check('遊戲伺服器驗證身分', me.user?.name === account.name && me.issuer === LOBBY, `GET /api/lobby/me → ${JSON.stringify(me)}`);

  // 5. 建房並以大廳帳號入座（WebSocket join 帶票證）
  await page.getByRole('button', { name: '建立房間' }).click();
  await page.waitForURL(/\/r\/[A-Za-z0-9]{6}$/);
  await waitStatus('verified');
  await shot('05-room-before-join.png');
  await page.getByTestId('join-with-account').click();
  await page.getByTestId('seat-identity').waitFor();
  await shot('06-room-seated-verified.png');
  const seatText = await page.getByTestId('seat-list').innerText();
  check('以驗證過的名稱入座', seatText.includes(account.name), `座位列表含「${account.name}」`);

  // 6. 負向：沒票、竄改、別款遊戲的票證都被拒
  const negatives = await page.evaluate(async (lobby) => {
    const sdk = await import(`${lobby}/sdk/yc-game-auth.js`);
    const good = (await sdk.ticket('cheaty-mages')).ticket;
    const [h, p, s] = good.split('.');
    const fromB64 = (v) => new TextDecoder().decode(Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
    const toB64 = (v) => btoa(String.fromCharCode(...new TextEncoder().encode(v))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const payload = JSON.parse(fromB64(p));
    const forged = toB64(JSON.stringify({ ...payload, sub: 'u_admin', name: '冒名者' }));
    const other = (await sdk.ticket('j7')).ticket;
    const call = async (label, ticket) => {
      const r = await fetch('/api/lobby/me', { headers: ticket ? { authorization: `Bearer ${ticket}` } : {} });
      return { label, status: r.status, body: await r.json() };
    };
    return [
      await call('正確票證', good),
      await call('沒帶票證', null),
      await call('竄改 sub/name', `${h}.${forged}.${s}`),
      await call('給 j7 的票證', other),
    ];
  }, LOBBY);
  const [good, none, forged, other] = negatives;
  check('正確票證 200', good.status === 200, JSON.stringify(good.body));
  check('沒帶票證 401', none.status === 401, JSON.stringify(none.body));
  check('竄改票證 401', forged.status === 401, JSON.stringify(forged.body));
  check('其他遊戲票證 401', other.status === 401, JSON.stringify(other.body));

  // 7. 手機版
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-TW' });
  await mobile.addCookies(await context.cookies());
  const mpage = await mobile.newPage();
  await mpage.goto(page.url());
  await mpage.waitForSelector('[data-testid="lobby-account"][data-status="verified"]', { timeout: 15000 });
  await mpage.screenshot({ path: join(SHOT_DIR, '07-mobile-room-verified.png') });
  await mobile.close();

  // 8. 從遊戲登出 → 遊戲與大廳都回訪客
  await page.goto(GAME);
  await waitStatus('verified');
  await page.getByTestId('lobby-account').getByRole('button', { name: '登出' }).click();
  await waitStatus('guest');
  await shot('08-game-signed-out.png');
  check('遊戲內登出後為訪客', (await status()) === 'guest', 'AccountBar data-status=guest');
  await page.goto(LOBBY);
  await page.waitForLoadState('networkidle');
  await shot('09-lobby-signed-out.png');
  const after = await page.evaluate(async () => (await fetch('/api/session')).json());
  check('大廳 session 已清除', after.user === null, `GET /api/session → user=${JSON.stringify(after.user)}`);
} finally {
  writeFileSync(join(SHOT_DIR, 'results.json'), `${JSON.stringify({ lobby: LOBBY, game: GAME, email: account.email, results }, null, 2)}\n`);
  await browser.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
