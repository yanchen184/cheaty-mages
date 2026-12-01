import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { CardInst } from '../../shared/types';
import { SpellFace } from './Card';
import { CardInfoButton } from './CardDetail';
import { hitTest } from './selection';

/** 指標移動超過這個距離才視為拖曳，避免點擊被誤判。 */
const DRAG_THRESHOLD_PX = 8;

interface Ghost {
  uid: string;
  defId: string;
  x: number;
  y: number;
  offX: number;
  offY: number;
}

interface Props {
  cards: CardInst[];
  selected: ReadonlySet<string>;
  draggable: boolean;
  onSelect(card: CardInst): void;
  onDragZone(zone: string | null): void;
  onDragStart(): void;
  onDrop(card: CardInst, zone: string | null, spellUid: string | null): void;
  onDragCancel(): void;
}

export function Hand({ cards, selected, draggable, onSelect, onDragZone, onDragStart, onDrop, onDragCancel }: Props) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const press = useRef<{ card: CardInst; x: number; y: number; offX: number; offY: number; dragging: boolean; zone: string | null } | null>(
    null,
  );
  /** 拖曳放開後瀏覽器仍會補發一次 click，這個旗標讓該次 click 不觸發選牌。 */
  const dropped = useRef(false);

  function down(e: ReactPointerEvent<HTMLButtonElement>, card: CardInst) {
    dropped.current = false;
    if (!draggable || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    press.current = { card, x: e.clientX, y: e.clientY, offX: e.clientX - rect.left, offY: e.clientY - rect.top, dragging: false, zone: null };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function move(e: ReactPointerEvent<HTMLButtonElement>) {
    const p = press.current;
    if (!p) return;
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_THRESHOLD_PX) return;
      p.dragging = true;
      onDragStart();
    }
    setGhost({ uid: p.card.uid, defId: p.card.defId, x: e.clientX, y: e.clientY, offX: p.offX, offY: p.offY });
    const { zone } = hitTest(e.clientX, e.clientY);
    if (zone !== p.zone) {
      p.zone = zone;
      onDragZone(zone);
    }
  }

  function up(e: ReactPointerEvent<HTMLButtonElement>) {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (!p.dragging) return;
    e.preventDefault();
    dropped.current = true;
    setGhost(null);
    const { zone, spellUid } = hitTest(e.clientX, e.clientY);
    onDrop(p.card, zone, spellUid);
  }

  function cancel() {
    const p = press.current;
    press.current = null;
    setGhost(null);
    if (p?.dragging) onDragCancel();
  }

  return (
    <>
      <div className="hand" data-testid="hand" aria-label={`手牌 ${cards.length} 張`} style={{ '--mid': (cards.length - 1) / 2 } as CSSProperties}>
        {cards.map((c, i) => (
          <div
            key={c.uid}
            className={`card-slot hand-slot ${selected.has(c.uid) ? 'selected' : ''} ${ghost?.uid === c.uid ? 'lifted' : ''}`}
            style={{ '--i': i } as CSSProperties}
          >
            <button
              type="button"
              className={`hand-card ${selected.has(c.uid) ? 'selected' : ''}`}
              aria-pressed={selected.has(c.uid)}
              data-testid="hand-card"
              data-def={c.defId}
              onPointerDown={(e) => down(e, c)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={cancel}
              onClick={() => {
                if (dropped.current) {
                  dropped.current = false;
                  return;
                }
                onSelect(c);
              }}
            >
              <SpellFace defId={c.defId} />
            </button>
            <CardInfoButton kind="spell" defId={c.defId} />
          </div>
        ))}
        {cards.length === 0 && <p className="muted">沒有手牌</p>}
      </div>
      {ghost && (
        <div className="drag-ghost" style={{ transform: `translate3d(${ghost.x - ghost.offX}px, ${ghost.y - ghost.offY}px, 0)` }} aria-hidden>
          <SpellFace defId={ghost.defId} />
        </div>
      )}
    </>
  );
}
