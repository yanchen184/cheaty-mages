import { useState, type FormEvent } from 'react';
import { navigate } from '../App';

const CODE_INPUT = /^[A-HJ-NP-Z2-9]{6}$/;

export function Home() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <img src="/favicon.svg" alt="" width={72} height={72} />
      <h1>詐賭巫師 Online</h1>
      <p className="muted">2–4 人線上連線。押注鬥士，暗中施法，看誰最會作弊。</p>
      <button className="btn primary big" onClick={create} disabled={busy}>
        {busy ? '建立中…' : '建立房間'}
      </button>
      <form className="join-form" onSubmit={join}>
        <label htmlFor="code">或輸入房號加入</label>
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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="fine">牌名與數值為原創試作版，並非原版牌表。</p>
    </main>
  );
}
