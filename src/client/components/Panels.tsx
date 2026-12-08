import { getSpell } from '../../shared/cards';
import type { GameView } from '../../shared/view';
import { LOBBY_ORIGIN } from '../lobbyAccount';

interface RankingPanelProps {
  view: GameView;
  onRematch(): void;
  /** 嵌在結算框時沿用框的標題，不再重複顯示「最終排名」。 */
  labelledBy?: string;
}

export function RankingPanel({ view, onRematch, labelledBy }: RankingPanelProps) {
  if (!view.ranking) return null;
  const isHost = view.mySeat !== null && view.hostSeat === view.mySeat;
  return (
    <section className="panel ranking" data-testid="ranking" aria-labelledby={labelledBy}>
      {!labelledBy && <h2>最終排名</h2>}
      <ol>
        {view.ranking.map((r) => (
          <li key={r.seat} className={`${r.seat === view.mySeat ? 'me' : ''}${r.rank === 1 ? ' first' : ''}`.trim() || undefined}>
            <span className="rank">第 {r.rank} 名</span>
            <span className="name" title={r.name}>
              {r.name}
              {r.seat === view.mySeat && <span className="tag">你</span>}
            </span>
            <span className="score">
              <b>{r.gold}</b> 金幣・手牌 {r.handCount}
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
