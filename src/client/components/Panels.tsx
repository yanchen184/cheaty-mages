import { getSpell } from '../../shared/cards';
import type { GameView } from '../../shared/view';

export function RankingPanel({ view }: { view: GameView }) {
  if (!view.ranking) return null;
  return (
    <section className="panel ranking" data-testid="ranking">
      <h2>最終排名</h2>
      <ol>
        {view.ranking.map((r) => (
          <li key={r.seat} className={r.seat === view.mySeat ? 'me' : ''}>
            <span className="rank">第 {r.rank} 名</span>
            <span className="name" title={r.name}>
              {r.name}
            </span>
            <span>
              {r.gold} 金幣・手牌 {r.handCount}
            </span>
          </li>
        ))}
      </ol>
      <p className="muted fine">先比金幣，同分比手牌數。</p>
      <a className="btn primary" href="/">
        回首頁開新房
      </a>
    </section>
  );
}

export function LogPanel({ view }: { view: GameView }) {
  const recent = view.log.slice(-30).reverse();
  return (
    <details className="panel log" open>
      <summary>事件紀錄</summary>
      <ol data-testid="log">
        {recent.map((e) => (
          <li key={e.n}>{e.text}</li>
        ))}
      </ol>
      {view.discard.length > 0 && (
        <details>
          <summary>棄牌堆 {view.discard.length} 張</summary>
          <p className="fine">{view.discard.map((c) => getSpell(c.defId).name).join('、')}</p>
        </details>
      )}
    </details>
  );
}
