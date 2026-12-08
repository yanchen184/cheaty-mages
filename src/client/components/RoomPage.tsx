import { useEffect, useRef } from 'react';
import { beep, usePrefs } from '../prefs';
import { useRoom, type ConnStatus } from '../useRoom';
import { Lobby } from './Lobby';
import { useShuffleFx } from './ShuffleFx';
import { Table } from './Table';

interface Props {
  code: string;
}

export function RoomPage({ code }: Props) {
  const room = useRoom(code);
  const [prefs, setPrefs] = usePrefs();
  const { view, error, clearError } = room;
  const shuffle = useShuffleFx(view?.lastShuffle, view !== null);

  const myTurn =
    view !== null && view.mySeat !== null && view.turnSeat === view.mySeat && (view.phase === 'betting' || view.phase === 'casting');
  const wasMyTurn = useRef(false);
  useEffect(() => {
    if (myTurn && !wasMyTurn.current && prefs.sound) beep('turn');
    wasMyTurn.current = myTurn;
  }, [myTurn, prefs.sound]);

  useEffect(() => {
    if (!error) return;
    if (prefs.sound) beep('error');
    const t = window.setTimeout(clearError, 5000);
    return () => window.clearTimeout(t);
  }, [error, clearError, prefs.sound]);

  if (room.status === 'missing') {
    return (
      <main className="home">
        <h1>找不到房間 {code}</h1>
        <p className="muted">房號錯誤，或房間已超過 24 小時無人使用而過期。</p>
        <a className="btn primary" href="/">
          回首頁
        </a>
      </main>
    );
  }

  return (
    <div className="room">
      <header className="topbar">
        <a href="/" className="brand" aria-label="回首頁">
          <img src="/favicon.svg" alt="" width={24} height={24} />
          <span className="brand-name">詐賭巫師</span>
        </a>
        <span className="code" data-testid="room-code">
          <span className="code-label">房號 </span>
          <b>{code}</b>
        </span>
        <ConnBadge status={room.status} pending={room.pendingCount} />
        <div className="spacer" />
        <label className="toggle">
          <input type="checkbox" checked={prefs.reduceMotion} onChange={(e) => setPrefs({ reduceMotion: e.target.checked })} />
          減少動畫
        </label>
        <label className="toggle">
          <input type="checkbox" checked={prefs.sound} onChange={(e) => setPrefs({ sound: e.target.checked })} />
          音效
        </label>
      </header>

      {room.status === 'replaced' && (
        <div className="banner warn" role="alert">
          這個座位已在其他分頁開啟，本分頁已停止連線。
          <button className="btn small" onClick={room.reclaim}>
            改用這個分頁
          </button>
        </div>
      )}
      {view?.paused && (
        <div className="banner warn" role="status" data-testid="paused">
          對局暫停：等待 {view.paused} 重新連線
        </div>
      )}
      {error && (
        <div className="toast" role="alert" data-testid="toast">
          <span>{error}</span>
          <button className="link" onClick={clearError} aria-label="關閉訊息">
            ✕
          </button>
        </div>
      )}

      {!view ? (
        <p className="loading">連線中…</p>
      ) : view.phase === 'lobby' ? (
        <Lobby code={code} view={view} room={room} />
      ) : (
        <Table view={view} room={room} sound={prefs.sound} shuffle={shuffle} />
      )}
    </div>
  );
}

const STATUS_LABEL: Record<ConnStatus, string> = {
  connecting: '連線中',
  open: '已連線',
  reconnecting: '重新連線中…',
  replaced: '已移至其他分頁',
  kicked: '已被移出',
  missing: '房間不存在',
};

function ConnBadge({ status, pending }: { status: ConnStatus; pending: number }) {
  const label = status === 'open' && pending > 0 ? `送出中 ${pending}` : STATUS_LABEL[status];
  return (
    <span className={`conn ${status === 'open' ? 'ok' : 'bad'}`} data-testid="conn" data-status={status}>
      <span className="dot" aria-hidden />
      {label}
    </span>
  );
}
