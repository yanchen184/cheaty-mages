import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPELLS } from '../src/shared/cards';
import { firstPlayerShare, playGame, policyShare, seatShare, summarize, type GameRecord, type Policy } from './selfplay';

// L4 代理指標：無頭自對打。合格區間的理由寫在 cheaty-mages-spec.md 第 6 節第 23 項。
const GAMES = 1000;

function series(policiesFor: (seed: number) => Policy[], offset: number): GameRecord[] {
  return Array.from({ length: GAMES }, (_, i) => playGame(policiesFor(i), offset + i));
}

const smart2 = series(() => ['smart', 'smart'], 10_000);
const smart3 = series(() => ['smart', 'smart', 'smart'], 20_000);
const smart4 = series(() => ['smart', 'smart', 'smart', 'smart'], 30_000);
const vsRandom2 = series((i) => (i % 2 ? ['random', 'smart'] : ['smart', 'random']), 40_000);
const vsRandom4 = series((i) => (['random', 'random', 'random', 'random'] as Policy[]).map((p, s) => (s === i % 4 ? 'smart' : p)), 50_000);
const all = [...smart2, ...smart3, ...smart4];
const metrics = summarize(all, new Set(SPELLS.map((s) => s.id)).size);
const report = {
  metrics,
  smartVsRandom2: policyShare(vsRandom2, 'smart'),
  smartVsRandom4: policyShare(vsRandom4, 'smart'),
  seatShare: { 2: seatShare(smart2), 3: seatShare(smart3), 4: seatShare(smart4) },
  firstPlayer: { 2: firstPlayerShare(smart2), 3: firstPlayerShare(smart3), 4: firstPlayerShare(smart4) },
};
if (process.env.SELFPLAY_REPORT) writeFileSync(process.env.SELFPLAY_REPORT, `${JSON.stringify(report, null, 2)}\n`);

describe('L4 自對打代理指標（各 1000 局，固定種子）', () => {
  it('[L4-1] 局長：每局都打完 3 場，行動數中位 25–70、最長 < 200，沒有卡死', () => {
    expect(metrics.roundsPerGame).toEqual({ mean: 3, max: 3 });
    expect(metrics.actionsPerGame.p50).toBeGreaterThanOrEqual(25);
    expect(metrics.actionsPerGame.p50).toBeLessThanOrEqual(70);
    expect(metrics.actionsPerGame.max).toBeLessThan(200);
    expect(metrics.replayRate).toBeLessThanOrEqual(0.1);
  });

  it('[L4-2] 強弱：smart 對 random 勝率 ≥ 70%（2 人與 1 對 3）', () => {
    expect(report.smartVsRandom2).toBeGreaterThanOrEqual(0.7);
    expect(report.smartVsRandom4).toBeGreaterThanOrEqual(0.7);
  });

  it('[L4-3] 公平：每個座位與起始玩家的勝分都在 1/n ± 5pp', () => {
    for (const n of [2, 3, 4] as const) {
      for (const share of report.seatShare[n]) expect(Math.abs(share - 1 / n)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(report.firstPlayer[n] - 1 / n)).toBeLessThanOrEqual(0.05);
    }
  });

  it('[L4-4] 多樣性：1/2/3 隻押注各 ≥ 5%，20 種咒語都有人用，正規化熵 ≥ 0.75', () => {
    for (const n of ['1', '2', '3']) expect(metrics.betSizeShare[n]).toBeGreaterThanOrEqual(0.05);
    expect(metrics.distinctSpellsCast).toBe(new Set(SPELLS.map((s) => s.id)).size);
    expect(metrics.spellEntropy).toBeGreaterThanOrEqual(0.75);
  });

  it('[L4-5] 咒語有份量：爆冷率（非最高基礎戰力奪冠）15%–50%，每人每場平均出手 1–4 次', () => {
    expect(metrics.upsetRate).toBeGreaterThanOrEqual(0.15);
    expect(metrics.upsetRate).toBeLessThanOrEqual(0.5);
    expect(metrics.castsPerPlayerRound).toBeGreaterThanOrEqual(1);
    expect(metrics.castsPerPlayerRound).toBeLessThanOrEqual(4);
  });

  it('[L4-6] smart bot 的行動都合法（0 次被引擎拒絕）', () => {
    expect(metrics.rejectedSmart).toBe(0);
  });
});
