import { useState, type FormEvent } from 'react';
import { navigate } from '../App';
import { useLobbyAccount } from '../lobbyAccount';
import { AccountBar } from './AccountBar';
import { MAX_SEATS, MIN_PLAYERS, START_GOLD, TOTAL_ROUNDS } from '../../shared/types';

const CODE_INPUT = /^[A-HJ-NP-Z2-9]{6}$/;

const STEPS = [
  { art: '/art/fighters/knight.webp', title: '押注鬥士', text: '五位鬥士上場，選 1–3 位下注。押越少、命中賞金越高。' },
  { art: '/art/spells/cheer.webp', title: '暗中施法', text: '輪流對鬥士、裁判或玩家施咒，可以覆蓋著放。也能棄一張牌窺視。' },
  { art: '/art/judges/elder.webp', title: '裁判結算', text: '全員 PASS 後翻牌。魔力超過裁判上限會被解除或退場，戰力最高者勝。' },
] as const;

export function Home() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lobby = useLobbyAccount();

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/rooms', { method: 'POST' });
      const body = (await res.json()) as { code?: string; error?: string };
      if (!res.ok || !body.code) throw new Error(body.error ?? `建立失敗（HTTP ${res.status}）`);
      navigate(`/r/${body.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '建立失敗');
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (!CODE_INPUT.test(c)) {
      setError('房號是 6 碼英數（不含 I、O、0、1）');
      return;
    }
    navigate(`/r/${c}`);
  }

  return (
    <main className="home">
      <header className="home-hero">
        <img src="/favicon.svg" alt="" width={64} height={64} />
        <h1>詐賭巫師 Online</h1>
        <p className="home-tagline">
          {MIN_PLAYERS}–{MAX_SEATS} 人線上連線。押注鬥士，暗中施法，看誰最會作弊。
        </p>
      </header>

      <AccountBar account={lobby.account} onLogin={lobby.login} onLogout={lobby.logout} />

      <div className="home-choices">
        <section className="home-card" aria-labelledby="home-create">
          <h2 id="home-create">開新房間</h2>
          <ul className="home-points">
            <li>你會成為房主，拿到分享連結與 6 碼房號。</li>
            <li>朋友不夠也能玩：在等候室按「新增電腦玩家」補位。</li>
            <li>
              {MIN_PLAYERS}–{MAX_SEATS} 個座位，真人與電腦可混搭。
            </li>
          </ul>
          <button className="btn primary big" onClick={create} disabled={busy}>
            {busy ? '建立中…' : '建立房間'}
          </button>
        </section>

        <section className="home-card" aria-labelledby="home-join">
          <h2 id="home-join">加入朋友的房間</h2>
          <p className="muted">直接開朋友傳來的連結，或輸入房號。</p>
          <form className="join-form" onSubmit={join}>
            <label htmlFor="code">房號（6 碼英數，不含 I、O、0、1）</label>
            <div className="row">
              <input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={6}
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="ABC234"
              />
              <button className="btn" type="submit">
                加入
              </button>
            </div>
          </form>
        </section>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="home-how" aria-labelledby="home-how">
        <h2 id="home-how">
          一局 {TOTAL_ROUNDS} 場，每人開局 {START_GOLD} 金幣
        </h2>
        <ol className="home-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <img src={s.art} alt="" width={64} height={90} loading="lazy" />
              <div>
                <h3>
                  <span className="home-step-no">{i + 1}</span>
                  {s.title}
                </h3>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="muted fine">每場結束會列出裁判判定、每位鬥士的戰力計算、每人下注與賞金。三場後先比金幣，同分比手牌數。</p>
      </section>

      <p className="fine">牌名與數值為原創試作版，並非原版牌表。</p>
    </main>
  );
}
