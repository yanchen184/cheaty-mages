import { useEffect, useId, useRef } from 'react';
import { getFighter, getJudge, getSpell, JUDGEMENT_LABEL } from '../../shared/cards';
import { TOTAL_ROUNDS, type FighterResult, type PayoutResult, type RoundResult } from '../../shared/types';
import type { GameView } from '../../shared/view';
import { RankingPanel } from './Panels';

type Names = (seat: number) => string;

interface Props {
  result: RoundResult;
  view: GameView;
  names: Names;
  onClose(): void;
  onRematch(): void;
}

/** 對話框內的事件不往外層牌桌的選牌、拖曳處理器傳。 */
const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

const signed = (n: number) => (n >= 0 ? `＋${n}` : `−${Math.abs(n)}`);

/** 同一場結算的識別字串；換場或重打時會不同。 */
export function resultKey(r: RoundResult): string {
  return `${r.round}|${r.judgeId}|${r.fighters.map((f) => f.defId).join(',')}`;
}

export function SettlementSheet({ result, view, names, onClose, onRematch }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const finished = view.phase === 'finished';

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    if (dialog) dialog.scrollTop = 0;
    return () => dialog?.close();
  }, []);

  const close = () => {
    ref.current?.close();
    onClose();
  };

  const judge = getJudge(result.judgeId);
  const winner = result.winner === null ? null : result.fighters[result.winner];

  return (
    <dialog
      ref={ref}
      className={finished ? 'settle final' : 'settle'}
      aria-labelledby={titleId}
      data-testid="round-result"
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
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
      <div className="settle-body">
        <header className="settle-head">
          <p className="settle-kicker">
            第 {result.round}／{TOTAL_ROUNDS} 場{finished && '・遊戲結束'}
            {!result.counted && <span className="tag off">不計場次</span>}
            {result.payouts.length === 2 && (
              <span className="tag" data-testid="result-two-player">
                二人實驗模式
              </span>
            )}
          </p>
          <h2 id={titleId}>{finished ? '最終排名' : `第 ${result.round} 場結算`}</h2>
        </header>

        {finished && <RankingPanel view={view} onRematch={onRematch} labelledBy={titleId} />}
        {finished && (
          <h3 className="settle-details-title" id={`${titleId}-d`}>
            第 {result.round} 場結算明細
          </h3>
        )}

        <section className="settle-card" aria-label="裁判" data-testid="result-judge">
          <img src={`/art/judges/${judge.id}.webp`} alt="" width={72} height={72} />
          <div className="settle-card-main">
            <p className="settle-card-name">
              <span className="tag settle-role">裁判</span>
              {judge.name}
            </p>
            <p>
              魔力上限 <b className="settle-num">{result.baseManaLimit}</b>
              {result.manaLimit !== result.baseManaLimit && (
                <>
                  {' '}→ <b className="settle-num" data-testid="result-limit">{result.manaLimit}</b>（裁判身上的咒語調整）
                </>
              )}
            </p>
            <p className="fine muted">超過上限的鬥士{judge.judgement === 'eject' ? '直接退場' : '咒語全部解除'}</p>
          </div>
        </section>

        <section className={`settle-card${winner ? '' : ' none'}`} data-testid="result-winner" aria-live="polite">
          {winner ? (
            <>
              <img src={`/art/fighters/${winner.defId}.webp`} alt="" width={72} height={72} />
              <div className="settle-card-main">
                <p className="settle-card-name">
                  {winner.index + 1} 號 {getFighter(winner.defId).name}
                  <span className="tag ok">勝者</span>
                </p>
                <p>
                  基礎 {winner.basePower}
                  {winner.finalPower !== null && winner.finalPower !== winner.basePower && ` ${signed(winner.finalPower - winner.basePower)}（咒語）`} ＝{' '}
                  <b className="settle-num win">{winner.finalPower}</b>
                </p>
                <p className="fine">
                  魔力 {winner.mana}／{result.manaLimit}・賞金 {winner.prize}
                </p>
                {result.tie && (
                  <p className="fine" data-testid="result-tie">
                    最高戰力同分，依規則由基礎戰力較高者勝出。
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="settle-card-main">
              <p className="settle-card-name">
                無勝者
              </p>
              <p>所有鬥士都退場，本場每人得 0 金幣。</p>
            </div>
          )}
        </section>

        <section aria-labelledby={`${titleId}-f`}>
          <h3 id={`${titleId}-f`} className="settle-h3">
            鬥士戰力計算
          </h3>
          <ol className="settle-fighters">
            {result.fighters.map((f) => (
              <FighterRow key={f.index} f={f} limit={result.manaLimit} win={f.index === result.winner} names={names} />
            ))}
          </ol>
        </section>

        <section aria-labelledby={`${titleId}-p`}>
          <h3 id={`${titleId}-p`} className="settle-h3">
            下注與賞金
          </h3>
          <ul className="settle-payouts">
            {result.payouts.map((p) => (
              <PayoutRow key={p.seat} p={p} name={names(p.seat)} me={p.seat === view.mySeat} />
            ))}
          </ul>
        </section>

        {!finished && (
          <p className="settle-next" data-testid="result-next">
            {result.counted ? `下一場：第 ${result.round + 1}／${TOTAL_ROUNDS} 場。` : `本場不計場次，重打第 ${result.round} 場。`}
            先補牌，所有人補完後開始下注。
          </p>
        )}

        <footer className="settle-foot">
          <button type="button" className={finished ? 'btn' : 'btn primary'} data-testid="result-close" onClick={close} ref={closeRef}>
            {finished ? '查看牌桌' : '前往補牌'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function FighterRow({ f, limit, win, names }: { f: FighterResult; limit: number; win: boolean; names: Names }) {
  const def = getFighter(f.defId);
  const voided = f.judgement !== 'none';
  return (
    <li className={`settle-fighter${win ? ' win' : ''}${f.judgement === 'eject' ? ' out' : ''}`} data-testid="result-fighter" data-index={f.index}>
      <img src={`/art/fighters/${f.defId}.webp`} alt="" width={44} height={62} />
      <div className="settle-fighter-main">
        <p className="settle-fighter-name">
          <span>
            {f.index + 1} 號 {def.name}
          </span>
          {def.undead && <span className="tag">亡靈・戰力增減反轉</span>}
          {win && <span className="tag ok">勝者</span>}
        </p>
        <p className="settle-calc" data-testid="result-calc">
          <span>基礎 {f.basePower}</span>
          {f.spells.map((s, i) => {
            const spell = getSpell(s.defId);
            const delta = voided ? spell.text : s.power !== 0 ? signed(s.power) : s.prize !== 0 ? `賞金${signed(s.prize)}` : '±0';
            return (
              <span key={i} className={`settle-spell${voided ? ' void' : ''}`}>
                {delta} {spell.name}
                <small title={names(s.ownerSeat)}>
                  （{names(s.ownerSeat)}
                  {s.foul ? '・違規' : ''}）
                </small>
              </span>
            );
          })}
          <span className="settle-eq">
            ＝ <b>{f.finalPower ?? '退場'}</b>
          </span>
        </p>
        <p className="fine">
          魔力 {f.mana}／{limit}
          {f.overLimit && <span className="tag off">超過上限・{JUDGEMENT_LABEL[f.judgement as 'dispel' | 'eject']}</span>}
          ・賞金 {f.prize}
        </p>
      </div>
    </li>
  );
}

function PayoutRow({ p, name, me }: { p: PayoutResult; name: string; me: boolean }) {
  return (
    <li className={`settle-payout${p.hit ? ' hit' : ''}${me ? ' me' : ''}`} data-testid="result-payout" data-seat={p.seat}>
      <p className="settle-payout-name" title={name}>
        {name}
        {me && <span className="tag">你</span>}
      </p>
      <p className="fine">
        押 {p.bet.length ? p.bet.map((n) => `${n + 1} 號`).join('、') : '—'}・{p.multiplierLabel}
      </p>
      <p>
        {p.hit ? (
          <>
            命中：{p.base}
            {p.modifier !== 0 && ` ${signed(p.modifier)}（咒語區加成）`} ＝ <b>＋{p.total}</b>
          </>
        ) : (
          <>未中：＋0</>
        )}
      </p>
      <p className="settle-gold">
        目前 <b>{p.goldAfter}</b> 金幣
      </p>
    </li>
  );
}
