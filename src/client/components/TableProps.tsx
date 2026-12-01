import { useEffect, useId, useState } from 'react';
import { beep, type BeepKind } from '../prefs';

interface Props {
  sound: boolean;
}

/** 不可互動的桌邊裝飾，依牌桌四角分配。 */
const DECOR = {
  tl: ['candles.webp'],
  tr: ['orrery.webp', 'tea.svg'],
  bl: ['potion.webp'],
  br: ['beer.svg', 'coins.webp', 'flowers.webp'],
} as const;

function Decor({ corner }: { corner: keyof typeof DECOR }) {
  return DECOR[corner].map((file) => (
    <img key={file} className={`decor decor-${file.split('.')[0]}`} src={`/art/props/${file}`} alt="" aria-hidden="true" draggable={false} width={160} height={160} />
  ));
}

/** 桌邊擺設：只改本機畫面與音效，不送出任何對局行動。 */
export function TableProps({ sound }: Props) {
  const [lampOn, setLampOn] = useState(false);
  const [glow, setGlow] = useState(0);
  const [bookOpen, setBookOpen] = useState(false);
  const bookId = useId();

  useEffect(() => {
    if (!bookOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setBookOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bookOpen]);

  function chime(kind: BeepKind) {
    if (sound) beep(kind);
  }

  return (
    <div className="table-props" data-testid="table-props">
      <div className="corner corner-tl">
        <Decor corner="tl" />
        <button
          type="button"
          className="prop prop-lamp"
          aria-pressed={lampOn}
          aria-label={lampOn ? '熄滅油燈' : '點亮油燈'}
          data-testid="prop-lamp"
          onClick={() => {
            setLampOn((v) => !v);
            chime('lamp');
          }}
        >
          <img src="/art/props/lamp.webp" alt="" width={160} height={160} />
        </button>
      </div>
      <div className="corner corner-tr">
        <Decor corner="tr" />
        <button
          type="button"
          className="prop prop-crystal"
          aria-label="輕觸水晶"
          data-testid="prop-crystal"
          data-glow={glow}
          onClick={() => {
            setGlow((n) => n + 1);
            chime('crystal');
          }}
        >
          <img key={glow} className={glow > 0 ? 'shine' : undefined} src="/art/props/crystal.webp" alt="" width={160} height={160} />
        </button>
      </div>
      <div className="corner corner-bl">
        <Decor corner="bl" />
        <div className="prop-book-wrap">
          <button
            type="button"
            className="prop prop-book"
            aria-expanded={bookOpen}
            aria-controls={bookId}
            aria-label="規則速查"
            data-testid="prop-book"
            onClick={() => {
              setBookOpen((v) => !v);
              chime('book');
            }}
          >
            <img src="/art/props/book.webp" alt="" width={160} height={160} />
          </button>
          {bookOpen && (
            <div className="rule-note" id={bookId} role="region" aria-label="規則速查" data-testid="rule-note">
              <ul>
                <li>下注：輪流秘密押 1–3 位鬥士，只公開押注數量。</li>
                <li>施法：輪流打一張咒語、棄一張手牌窺視某鬥士的覆蓋咒語，或 PASS；PASS 後本場不再行動。</li>
                <li>翻牌：全員 PASS 後翻開覆蓋咒語；鬥士魔力超過裁判上限才觸發裁定。</li>
                <li>勝負：未退場鬥士最終戰力最高者勝，同分比基礎戰力。三場後比金幣。</li>
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="corner corner-br">
        <Decor corner="br" />
      </div>
    </div>
  );
}
