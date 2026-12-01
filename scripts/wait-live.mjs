// 等正式站穩定送出這次建置的首頁與資產：首頁引用 dist/index.html 的同一組 /assets/ 檔案，
// 且每個資產回 JS/CSS 而不是 HTML。連續通過 STABLE 次才結束，逾時以非 0 結束。
// 用法：node scripts/wait-live.mjs https://ws.yanchen.app
import { readFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node scripts/wait-live.mjs <base-url>');
const STABLE = 6;
const INTERVAL_MS = 5_000;
const TIMEOUT_MS = 300_000;

const built = readFileSync('dist/index.html', 'utf8');
const assets = [...new Set(built.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? [])];
if (assets.length === 0) throw new Error('dist/index.html 沒有 /assets/ 檔案');

const expectedType = (path) => (path.endsWith('.css') ? 'text/css' : 'javascript');

async function check() {
  const home = await fetch(new URL('/', base));
  const html = await home.text();
  const missing = assets.filter((a) => !html.includes(a));
  if (missing.length) return `首頁還沒引用 ${missing.join(', ')}`;
  for (const a of assets) {
    const res = await fetch(new URL(a, base));
    const type = res.headers.get('content-type') ?? '';
    await res.arrayBuffer();
    if (!res.ok || !type.includes(expectedType(a))) return `${a} → ${res.status} ${type}`;
  }
  return null;
}

const deadline = Date.now() + TIMEOUT_MS;
let streak = 0;
while (Date.now() < deadline) {
  const problem = await check().catch((e) => String(e));
  streak = problem ? 0 : streak + 1;
  console.log(problem ? `等待中：${problem}` : `一致 ${streak}/${STABLE}`);
  if (streak >= STABLE) process.exit(0);
  await new Promise((r) => setTimeout(r, INTERVAL_MS));
}
console.error('正式站資產在時限內沒有穩定');
process.exit(1);
