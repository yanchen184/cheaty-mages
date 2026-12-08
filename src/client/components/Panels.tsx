import { getSpell } from '../../shared/cards';
import type { GameView } from '../../shared/view';
import { LOBBY_ORIGIN } from '../lobbyAccount';

interface RankingPanelProps {
  view: GameView;
  onRematch(): void;
}

export function RankingPanel({ view, onRematch }: RankingPanelProps) {
  if (!view.ranking) return null;
  const isHost = view.mySeat !== null && view.hostSeat === view.mySeat;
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
      <div className="ranking-actions">
        {isHost ? (
          <button type="button" className="btn primary" data-testid="rematch" onClick={onRematch}>
            同桌再來一局
          </button>
        ) : (
          <p className="muted fine" data-testid="rematch-wait">
            等房主開新的一局，或先離開。
          </p>
        )}
        <a className="btn" href="/" data-testid="new-room">
          回首頁開新房
        </a>
        <a className="btn" href={LOBBY_ORIGIN} data-testid="back-lobby">
          回遊戲大廳
        </a>
      </div>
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
