import { getFighter, getJudge, getSpell, JUDGEMENT_LABEL } from '../../shared/cards';
import type { RoundResult } from '../../shared/types';
import type { GameView } from '../../shared/view';

type Names = (seat: number) => string;

export function ResultPanel({ result, names }: { result: RoundResult; names: Names }) {
  const judge = getJudge(result.judgeId);
  return (
    <section className="panel result" data-testid="round-result" aria-label={`第 ${result.round} 場結算`}>
      <h3>
        第 {result.round} 場結算
        {!result.counted && <span className="tag off">不計場次</span>}
      </h3>
      <p className="muted">
        裁判 {judge.name}・魔力上限 {result.manaLimit}・勝者{' '}
        <b>{result.winner === null ? '無（全員退場）' : `${result.winner + 1} 號 ${getFighter(result.fighters[result.winner].defId).name}`}</b>
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>鬥士</th>
              <th>魔力</th>
              <th>裁定</th>
              <th>戰力</th>
              <th>咒語</th>
            </tr>
          </thead>
          <tbody>
            {result.fighters.map((f) => (
              <tr key={f.index} className={result.winner === f.index ? 'win' : ''}>
                <td>{f.index + 1}</td>
                <td>{getFighter(f.defId).name}</td>
                <td>
                  {f.mana}
                  {f.overLimit && ' ⚠'}
                </td>
                <td>{f.judgement === 'none' ? '—' : JUDGEMENT_LABEL[f.judgement]}</td>
                <td>
                  {f.basePower} → {f.finalPower ?? '退場'}
                </td>
                <td className="fine">
                  {f.spells.map((s) => `${getSpell(s.defId).name}（${names(s.ownerSeat)}${s.foul ? '・違規' : ''}）`).join('、') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="payouts">
        {result.payouts.map((p) => (
          <li key={p.seat} className={p.hit ? 'ok' : ''}>
            {names(p.seat)}：押 {p.bet.map((n) => `#${n + 1}`).join(' ')}，{p.hit ? `命中 ${p.multiplierLabel}` : '未中'}
            {p.modifier !== 0 && `，加成 ${p.modifier > 0 ? '+' : ''}${p.modifier}`}，得 <b>{p.total}</b> 金幣
          </li>
        ))}
      </ul>
    </section>
  );
}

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
