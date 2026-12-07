import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { DeckKind, ShuffleEvent } from '../../shared/types';

/** 動畫播放時間；減少動畫時改成同樣時間的靜態提示。 */
export const SHUFFLE_FX_MS = 1600;

const DECK_LABEL: Record<DeckKind, string> = { spell: '咒語牌庫', fighter: '鬥士牌庫', judge: '裁判牌庫' };
const CARDS = 6;

/**
 * 只播放這個頁面親眼看到的新洗牌事件：頁面載入時已存在的事件不重播；
 * 斷線重連期間保留的畫面沿用同一個紀錄，重連後只播放序號更新的那一筆。
 */
export function useShuffleFx(event: ShuffleEvent | null | undefined, ready: boolean): ShuffleEvent | null {
  const seen = useRef<number | null>(null);
  const [active, setActive] = useState<ShuffleEvent | null>(null);
  const seq = event?.seq ?? 0;

  useEffect(() => {
    if (!ready) return;
    if (seen.current === null || seq < seen.current) {
      seen.current = seq;
      return;
    }
    if (seq > seen.current && event) {
      seen.current = seq;
      setActive(event);
    }
  }, [ready, seq, event]);

  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => setActive(null), SHUFFLE_FX_MS);
    return () => window.clearTimeout(t);
  }, [active]);

  return active;
}

export function shuffleText(event: ShuffleEvent): string {
  return `洗牌：${event.decks.map((d) => `${DECK_LABEL[d.deck]} ${d.count} 張`).join('、')}`;
}

/** 牌桌上方的洗牌動畫：不攔截點擊，只顯示牌庫種類與張數，不含牌序。 */
export function ShuffleFx({ event }: { event: ShuffleEvent }) {
  return (
    <div
      className="shuffle-fx"
      role="status"
      aria-live="polite"
      data-testid="shuffle-fx"
      data-seq={event.seq}
      data-decks={event.decks.map((d) => d.deck).join(' ')}
    >
      <div className="shuffle-decks" aria-hidden="true">
        {event.decks.map((d) => (
          <div key={d.deck} className={`shuffle-deck deck-${d.deck}`}>
            {Array.from({ length: CARDS }, (_, i) => (
              <i key={i} className={`shuffle-card ${i % 2 === 0 ? 'left' : 'right'}`} style={{ '--i': i } as CSSProperties} />
            ))}
          </div>
        ))}
      </div>
      <p className="shuffle-label">{shuffleText(event)}</p>
    </div>
  );
}
