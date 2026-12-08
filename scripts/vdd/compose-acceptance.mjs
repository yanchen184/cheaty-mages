// 驗收片合成：兩位玩家畫面左右並排（1600x900），上方標示視角與該玩家的步驟字幕，下方共用字幕。
// 用法：node scripts/vdd/compose-acceptance.mjs <錄影資料夾> <輸出 mp4>
// 需要 PATH 上有 ffmpeg；時間軸以 events.json 的牆鐘毫秒換算。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error('用法：compose-acceptance.mjs <錄影資料夾> <輸出 mp4>');
const run = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
const FONT = 'C\\:/Windows/Fonts/msjhbd.ttc';
const SPEED = 1.5;
const INTRO = 3;

const ev = run.events;
const T0 = Math.max(...ev.filter((e) => e.text === '大廳登入頁').map((e) => e.t)) + 300;
const TEND = ev.find((e) => e.text === 'end').t;
const rel = (t) => (t - T0) / 1000;
const find = (who, text) => ev.find((e) => e.who === who && e.text.startsWith(text));
const fastFrom = rel(ev.find((e) => e.kind === 'mark' && e.text.startsWith('phase betting round 2')).t);
const fastTo = rel(ev.find((e) => e.kind === 'caption' && e.text.startsWith('三場結束')).t);
const total = rel(TEND);

const vid = (who, role) => run.videos.find((v) => v.who === who && v.role === role);
const txtDir = path.join(dir, 'captions');
fs.mkdirSync(txtDir, { recursive: true });
let n = 0;
const textFile = (s) => {
  const f = path.join(txtDir, `${n++}.txt`).replaceAll('\\', '/');
  fs.writeFileSync(f, s, 'utf8');
  return f.replace(':', '\\:');
};

/** 每條字幕顯示到同一軌的下一條字幕為止，最晚到 until。 */
function lane(filter, until = total) {
  const cs = ev.filter((e) => e.kind === 'caption' && filter(e) && rel(e.t) < until);
  return cs.map((c, i) => ({ text: c.text, a: rel(c.t), b: i + 1 < cs.length ? rel(cs[i + 1].t) : until }));
}

const draw = (items, opts) =>
  items
    .map(
      ({ text, a, b }) =>
        `drawtext=fontfile='${FONT}':textfile='${textFile(text)}':fontsize=${opts.size}:fontcolor=${opts.color}:x=${opts.x}:y=${opts.y}:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})'`,
    )
    .join(',');

const inputs = [];
const panel = (who) => {
  const lobby = vid(who, 'lobby');
  const game = vid(who, 'game');
  const sw = find(who, '詐賭巫師首頁').t;
  const li = inputs.push(path.join(dir, lobby.file)) - 1;
  const gi = inputs.push(path.join(dir, game.file)) - 1;
  const l0 = (T0 - lobby.t) / 1000;
  const l1 = (sw - lobby.t) / 1000;
  const g0 = (sw - game.t) / 1000;
  const g1 = (TEND - game.t) / 1000;
  return [
    `[${li}:v]trim=${l0.toFixed(3)}:${l1.toFixed(3)},setpts=PTS-STARTPTS,fps=30[${who}l]`,
    `[${gi}:v]trim=${g0.toFixed(3)}:${g1.toFixed(3)},setpts=PTS-STARTPTS,fps=30[${who}g]`,
    `[${who}l][${who}g]concat=n=2:v=1:a=0,crop=768:755:0:0,setsar=1[${who}]`,
  ];
};

const head = { size: 26, color: 'white', y: 9 };
const parts = [
  ...panel('A'),
  ...panel('B'),
  `color=c=0x14100c:s=1600x900:r=30[bg]`,
  `[bg][A]overlay=16:48:shortest=1[bgA]`,
  `[bgA][B]overlay=816:48,` +
    `drawbox=x=0:y=0:w=800:h=46:color=0x7a2d1f:t=fill,drawbox=x=800:y=0:w=800:h=46:color=0x1f4a6e:t=fill,` +
    `drawtext=fontfile='${FONT}':textfile='${textFile('玩家甲視角（房主）')}':fontsize=26:fontcolor=0xffd98a:x=16:y=9,` +
    `drawtext=fontfile='${FONT}':textfile='${textFile('玩家乙視角')}':fontsize=26:fontcolor=0xbfe3ff:x=816:y=9,` +
    draw(lane((e) => e.who === 'A', fastTo), { ...head, x: 270 }) +
    ',' +
    draw(lane((e) => e.who === 'B', fastTo), { ...head, x: 960 }) +
    ',' +
    draw(lane((e) => e.who === 'both'), { size: 36, color: 'white', x: '(w-text_w)/2', y: 830 }) +
    `[wall]`,
  `[wall]split=3[w1][w2][w3]`,
  `[w1]trim=0:${fastFrom.toFixed(3)},setpts=PTS-STARTPTS[s1]`,
  `[w2]trim=${fastFrom.toFixed(3)}:${fastTo.toFixed(3)},setpts=(PTS-STARTPTS)/${SPEED},` +
    `drawbox=x=1410:y=820:w=176:h=54:color=0xc8102e:t=fill,drawtext=fontfile='${FONT}':textfile='${textFile(`${SPEED}× 快轉`)}':fontsize=30:fontcolor=white:x=1430:y=830[s2]`,
  `[w3]trim=${fastTo.toFixed(3)}:${total.toFixed(3)},setpts=PTS-STARTPTS[s3]`,
  `[s1]split=2[s1a][s1b]`,
  `[s1b]trim=0:0.04,setpts=PTS-STARTPTS,loop=loop=${INTRO * 30}:size=1:start=0,setpts=N/30/TB,boxblur=18:2,` +
    `drawbox=x=0:y=300:w=1600:h=260:color=black@0.55:t=fill,` +
    `drawtext=fontfile='${FONT}':textfile='${textFile('詐賭巫師 Online・正式環境驗收')}':fontsize=64:fontcolor=0xffd98a:x=(w-text_w)/2:y=335,` +
    `drawtext=fontfile='${FONT}':textfile='${textFile('大廳登入 → 兩人同桌 → 三場對局 → 最終排名（真人雙視角）')}':fontsize=36:fontcolor=white:x=(w-text_w)/2:y=450[intro]`,
  `[intro][s1a][s2][s3]concat=n=4:v=1:a=0,format=yuv420p[v]`,
];

fs.writeFileSync(path.join(dir, 'filter.txt'), parts.join(';\n'));
const args = ['-y', '-v', 'error'];
for (const i of inputs) args.push('-i', i);
args.push('-filter_complex_script', path.join(dir, 'filter.txt'), '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-r', '30', '-movflags', '+faststart', out);
execFileSync('ffmpeg', args, { stdio: 'inherit' });

const segs = { intro: INTRO, s1: fastFrom, s2: (fastTo - fastFrom) / SPEED, s3: total - fastTo };
const map = (t) => INTRO + (t <= fastFrom ? t : t <= fastTo ? fastFrom + (t - fastFrom) / SPEED : fastFrom + segs.s2 + (t - fastTo));
const timeline = ev.map((e) => ({ out: +map(rel(e.t)).toFixed(2), who: e.who, kind: e.kind, text: e.text }));
fs.writeFileSync(path.join(dir, 'timeline-acceptance.json'), JSON.stringify({ segs, timeline }, null, 2));
console.log('合成完成', out, segs);
