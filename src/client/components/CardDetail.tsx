import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { getFighter, getSpell, TYPE_LABEL } from '../../shared/cards';

export type CardKind = 'fighter' | 'spell';

interface CardInfoButtonProps {
  kind: CardKind;
  defId: string;
}

/** 擋住事件往外層的選牌、選目標、拖曳處理器傳。React 事件會沿元件樹冒泡，dialog 內的事件也會傳到外層。 */
const stop = (e: SyntheticEvent) => e.stopPropagation();
const isolate = {
  onClick: stop,
  onKeyDown: stop,
  onPointerDown: stop,
  onPointerMove: stop,
  onPointerUp: stop,
};

function cardName(kind: CardKind, defId: string): string {
  return kind === 'fighter' ? getFighter(defId).name : getSpell(defId).name;
}

/** 卡面右上角的「詳情」按鈕；開啟後以對話框顯示完整牌面，只在本機作用。 */
export function CardInfoButton({ kind, defId }: CardInfoButtonProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const name = cardName(kind, defId);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="card-info"
        aria-label={`查看「${name}」詳情`}
        aria-haspopup="dialog"
        data-testid="card-info"
        data-def={defId}
        {...isolate}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <span aria-hidden>i</span>
      </button>
      {open && (
        <CardDetail
          kind={kind}
          defId={defId}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function CardDetail({ kind, defId, onClose }: CardInfoButtonProps & { onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  /** 先關閉 modal，焦點才能移回對話框外的詳情鈕。 */
  const close = () => {
    ref.current?.close();
    onClose();
  };

  const titleId = `card-detail-${kind}-${defId}`;
  return (
    <dialog
      ref={ref}
      className={`card-detail ${kind}`}
      aria-labelledby={titleId}
      data-testid="card-detail"
      {...isolate}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="card-detail-body">
        <div
          className="card-detail-art"
          style={{
            backgroundImage: `url(/art/${kind === 'fighter' ? 'fighters' : 'spells'}/${defId}.webp)`,
          }}
          aria-hidden
        />
        {kind === 'fighter' ? <FighterDetail defId={defId} titleId={titleId} /> : <SpellDetail defId={defId} titleId={titleId} />}
        <button type="button" className="btn card-detail-close" onClick={close} autoFocus>
          關閉
        </button>
      </div>
    </dialog>
  );
}

function FighterDetail({ defId, titleId }: { defId: string; titleId: string }) {
  const f = getFighter(defId);
  return (
    <>
      <h2 id={titleId}>{f.name}</h2>
      <dl className="card-detail-stats">
        <div>
          <dt>基礎戰力</dt>
          <dd>{f.power}</dd>
        </div>
        <div>
          <dt>獎金倍率基數</dt>
          <dd>¥{f.prize}</dd>
        </div>
      </dl>
      <p className="card-detail-text" data-testid="card-detail-text">
        {f.ability || '沒有特殊能力。'}
      </p>
    </>
  );
}

function SpellDetail({ defId, titleId }: { defId: string; titleId: string }) {
  const s = getSpell(defId);
  return (
    <>
      <h2 id={titleId}>{s.name}</h2>
      <dl className="card-detail-stats">
        <div>
          <dt>魔力</dt>
          <dd>{s.mana}</dd>
        </div>
        <div>
          <dt>類型</dt>
          <dd>{TYPE_LABEL[s.type]}</dd>
        </div>
      </dl>
      {(s.forbidden || s.enduring) && (
        <p className="card-detail-badges">
          {s.forbidden && <span className="badge danger">禁咒</span>}
          {s.enduring && <span className="badge">持續</span>}
        </p>
      )}
      <p className="card-detail-text" data-testid="card-detail-text">
        {s.text}
      </p>
    </>
  );
}
