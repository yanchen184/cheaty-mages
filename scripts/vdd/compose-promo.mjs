// 宣傳片合成：只剪玩家甲（1280x720 錄影）的真實畫面，放大成 1728x972 置於 1920x1080 上方，下方 108px 是字幕區，加片頭、片尾。
// 用法：node scripts/vdd/compose-promo.mjs <錄影資料夾> <輸出 mp4>
// 需要 PATH 上有 ffmpeg；每段的起訖用 events.json 的事件時間定位。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error('用法：compose-promo.mjs <錄影資料夾> <輸出 mp4>');
const run = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
const FONT = 'C\\:/Windows/Fonts/msjhbd.ttc';
const W = 1920;
const H = 1080;
const FADE = 0.2;
const VW = 1728;
const VH = 972;

const ev = run.events.filter((e) => e.who !== 'B');
const at = (pred, nth = 0) => {
  const hit = ev.filter(pred)[nth];
  if (!hit) throw new Error(`找不到事件：${pred}`);
  return hit.t;
};
const cap = (s, nth) => at((e) => e.kind === 'caption' && e.text.startsWith(s), nth);
const act = (s, nth) => at((e) => e.kind === 'action' && e.text.startsWith(s), nth);
const mark = (s) => at((e) => e.kind === 'mark' && e.text.startsWith(s));
const cast = (round) => at((e) => e.kind === 'caption' && e.who === 'A' && e.text.includes('施放'), round - 1);
const castAct = (round) => act('施放', round - 1);

const lobby = run.videos.find((v) => v.who === 'A' && v.role === 'lobby');
const game = run.videos.find((v) => v.who === 'A' && v.role === 'game');

/** 每段：來源影片、牆鐘起訖（毫秒）、字幕。 */
const shots = [
  { v: lobby, a: act('已登入大廳') - 300, b: act('詐賭巫師首頁') - 2600, text: '從遊戲大廳登入，一鍵進入詐賭巫師' },
  { v: game, a: cap('玩家甲建立房間'), b: act('新增電腦玩家') + 1500, text: '開房、朋友輸入房號入座，人不夠就補電腦' },
  { v: game, a: mark('phase betting round 1') + 300, b: act('下注') + 900, text: '每場先押注：選一位你看好的鬥士' },
  { v: game, a: cast(1) - 300, b: castAct(1) + 3500, text: '再對鬥士施咒：幫自己押的，陷害別人押的' },
  { v: game, a: mark('phase refresh round 1') + 300, b: mark('phase refresh round 1') + 5800, text: '裁判判定戰力，勝者鬥士為押注者賺進金幣' },
  { v: game, a: cast(2) - 300, b: castAct(2) + 2200, text: '覆蓋施放的咒語，對手看不到你動了什麼手腳' },
  { v: game, a: cast(3) - 300, b: castAct(3) + 2000, text: '三場對局，每一場都要重新押注、重新算計' },
  { v: game, a: cap('三場結束'), b: cap('三場結束') + 4500, text: '三場結束，金幣最多的巫師勝出' },
];

const txtDir = path.join(dir, 'captions-promo');
fs.mkdirSync(txtDir, { recursive: true });
let n = 0;
const textFile = (s) => {
  const f = path.join(txtDir, `${n++}.txt`).replaceAll('\\', '/');
  fs.writeFileSync(f, s, 'utf8');
  return f.replace(':', '\\:');
};
const caption = (s) =>
  `drawtext=fontfile='${FONT}':textfile='${textFile(s)}':fontsize=52:fontcolor=white:x=(w-text_w)/2:y=${VH + 26}`;

const inputs = [lobby.file, game.file].map((f) => path.join(dir, f));
const src = (v) => (v === lobby ? 0 : 1);
const parts = [];
const labels = [];
shots.forEach((s, i) => {
  const a = (s.a - s.v.t) / 1000;
  const b = (s.b - s.v.t) / 1000;
  const d = b - a;
  parts.push(
    `[${src(s.v)}:v]trim=${a.toFixed(3)}:${b.toFixed(3)},setpts=PTS-STARTPTS,fps=30,scale=${VW}:${VH}:flags=lanczos,setsar=1,pad=${W}:${H}:${(W - VW) / 2}:0:color=0x14100c,` +
      `${caption(s.text)},fade=in:st=0:d=${FADE},fade=out:st=${(d - FADE).toFixed(3)}:d=${FADE}[c${i}]`,
  );
  labels.push({ label: `c${i}`, d, text: s.text });
});

/** 片頭片尾：取真實畫面的單一影格模糊後疊字。 */
const card = (label, v, t, secs, title, sub) => {
  const ss = ((t - v.t) / 1000).toFixed(3);
  parts.push(
    `[${src(v)}:v]trim=${ss}:${(+ss + 0.05).toFixed(3)},setpts=PTS-STARTPTS,scale=${W}:${H}:flags=lanczos,setsar=1,` +
      `loop=loop=${secs * 30}:size=1:start=0,setpts=N/30/TB,boxblur=20:2,` +
      `drawbox=x=0:y=360:w=${W}:h=360:color=black@0.55:t=fill,` +
      `drawtext=fontfile='${FONT}':textfile='${textFile(title)}':fontsize=96:fontcolor=0xffd98a:x=(w-text_w)/2:y=420,` +
      `drawtext=fontfile='${FONT}':textfile='${textFile(sub)}':fontsize=48:fontcolor=white:x=(w-text_w)/2:y=575,` +
      `fade=in:st=0:d=0.4,fade=out:st=${secs - 0.4}:d=0.4[${label}]`,
  );
};
card('intro', game, castAct(1), 3, '詐賭巫師 Online', '押注鬥士，再偷偷對它施咒');
card('outro', game, cap('三場結束') + 2500, 4, '2–4 人線上同桌', 'game.yanchen.app　遊戲大廳 → 詐賭巫師');

const order = ['intro', ...labels.map((l) => l.label), 'outro'];
parts.push(`${order.map((l) => `[${l}]`).join('')}concat=n=${order.length}:v=1:a=0,format=yuv420p[v]`);

fs.writeFileSync(path.join(dir, 'filter-promo.txt'), parts.join(';\n'));
const args = ['-y', '-v', 'error'];
for (const i of inputs) args.push('-i', i);
args.push('-filter_complex_script', path.join(dir, 'filter-promo.txt'), '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-r', '30', '-movflags', '+faststart', out);
execFileSync('ffmpeg', args, { stdio: 'inherit' });

let t = 3;
const timeline = labels.map((l) => {
  const row = { out: +t.toFixed(2), secs: +l.d.toFixed(2), text: l.text };
  t += l.d;
  return row;
});
fs.writeFileSync(path.join(dir, 'timeline-promo.json'), JSON.stringify({ total: +(t + 4).toFixed(2), timeline }, null, 2));
console.log('合成完成', out, '總長', (t + 4).toFixed(1), 's');
