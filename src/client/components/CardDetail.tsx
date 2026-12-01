import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { getFighter, getSpell, TYPE_LABEL } from '../../shared/cards';

export type CardKind = 'fighter' | 'spell';

/** 詳情內容：看得到牌面的鬥士／咒語，或只知道是覆蓋牌的 hidden。 */
export type CardDetailTarget = { kind: CardKind; defId: string } | { kind: 'hidden' };

type CardInfoButtonProps = CardDetailTarget & {
  /** 顯示在名稱下方的出處說明，例如誰施放的。 */
  context?: string;
  className?: string;
};

/** 擋住事件往外層的選牌、選目標、拖曳處理器傳。React 事件會沿元件樹冒泡，dialog 內的事件也會傳到外層。 */
const stop = (e: SyntheticEvent) => e.stopPropagation();
const isolate = {
  onClick: stop,
  onKeyDown: stop,
  onPointerDown: stop,
  onPointerMove: stop,
  onPointerUp: stop,
};

function cardName(target: CardDetailTarget): string {
  if (target.kind === 'hidden') return '覆蓋的咒語';
  return target.kind === 'fighter' ? getFighter(target.defId).name : getSpell(target.defId).name;
}

/** 卡面右上角的「詳情」按鈕；開啟後以對話框顯示完整牌面，只在本機作用。 */
export function CardInfoButton({ context, className = '', ...target }: CardInfoButtonProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const name = cardName(target);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`card-info ${className}`}
        aria-label={`查看「${name}」詳情`}
        aria-haspopup="dialog"
        data-testid="card-info"
        data-def={target.kind === 'hidden' ? undefined : target.defId}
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
          target={target}
          context={context}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function artUrl(target: CardDetailTarget): string {
  if (target.kind === 'hidden') return '/art/back.webp';
  return `/art/${target.kind === 'fighter' ? 'fighters' : 'spells'}/${target.defId}.webp`;
}

function CardDetail({ target, context, onClose }: { target: CardDetailTarget; context?: string; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  /** 先關閉 modal，焦點才能移回對話框外的詳情鈕。 */
  const close = () => {
    ref.current?.close();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className={`card-detail ${target.kind}`}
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
        <div className="card-detail-art" style={{ backgroundImage: `url(${artUrl(target)})` }} aria-hidden />
        <h2 id={titleId}>{cardName(target)}</h2>
        {context && (
          <p className="card-detail-context" data-testid="card-detail-context">
            {context}
          </p>
        )}
        {target.kind === 'fighter' && <FighterDetail defId={target.defId} />}
        {target.kind === 'spell' && <SpellDetail defId={target.defId} />}
        {target.kind === 'hidden' && (
          <p className="card-detail-text" data-testid="card-detail-text">
            翻開前只有施放者看得到內容。
          </p>
        )}
        <button type="button" className="btn card-detail-close" onClick={close} autoFocus>
          關閉
        </button>
      </div>
    </dialog>
  );
}

function FighterDetail({ defId }: { defId: string }) {
  const f = getFighter(defId);
  return (
    <>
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

function SpellDetail({ defId }: { defId: string }) {
  const s = getSpell(defId);
  return (
    <>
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
