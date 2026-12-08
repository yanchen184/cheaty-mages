import { useState, type FormEvent } from 'react';
import { MAX_NAME_LENGTH, MAX_SEATS } from '../../shared/types';
import type { GameView } from '../../shared/view';
import { lobbyTicket, useLobbyAccount } from '../lobbyAccount';
import type { RoomApi } from '../useRoom';
import { AccountBar } from './AccountBar';

const NAME_KEY = 'cm-name';

function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

interface Props {
  code: string;
  view: GameView;
  room: RoomApi;
}

export function Lobby({ code, view, room }: Props) {
  const [name, setName] = useState(savedName);
  const [joining, setJoining] = useState(false);
  const lobby = useLobbyAccount();
  const me = view.mySeat;
  const mine = me === null ? null : view.seats[me];
  const seated = view.seats.filter((s) => s !== null).length;
  const isHost = me !== null && view.hostSeat === me;
  const link = `${location.origin}/r/${code}`;

  function join(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    try {
      localStorage.setItem(NAME_KEY, n);
    } catch {
      // 暱稱只用於下次預填。
    }
    room.join(n);
  }

  async function joinWithAccount() {
    if (lobby.account.status !== 'verified') return;
    setJoining(true);
    try {
      room.join(lobby.account.user.name, await lobbyTicket());
    } catch {
      lobby.refresh();
    } finally {
      setJoining(false);
    }
  }

  return (
    <main className="lobby">
      <section className="panel">
        <h2>等候室</h2>
        <AccountBar account={lobby.account} onLogin={lobby.login} onLogout={lobby.logout} />
        {room.identity && mine !== null && (
          <p className="muted fine" data-testid="seat-identity">
            你的座位綁定大廳帳號 <b>{room.identity.name}</b>（遊戲伺服器已驗證票證）。
          </p>
        )}
        <div className="share">
          <code className="select">{link}</code>
          <button className="btn small" onClick={() => void navigator.clipboard?.writeText(link)}>
            複製連結
          </button>
        </div>
        <p className="muted fine">
          房號 <b data-testid="lobby-room-code">{code}</b>：朋友在首頁輸入房號，或直接開上面的連結。
        </p>
        <ol className="seat-list" data-testid="seat-list">
          {Array.from({ length: MAX_SEATS }, (_, i) => {
            const s = view.seats[i];
            return (
              <li key={i} className={s ? 'taken' : 'empty'} data-testid={`lobby-seat-${i}`}>
                <span className="seat-no">{i + 1}</span>
                {s ? (
                  <>
                    <span className="name" title={s.name}>
                      {s.name}
                    </span>
                    <span className="tags">
                      {view.hostSeat === i && <span className="tag">房主</span>}
                      {s.bot && <span className="tag bot">電腦</span>}
                      {i === me && <span className="tag me">你</span>}
                      {!s.connected && <span className="tag off">離線</span>}
                      <span className={`tag ${s.ready ? 'ok' : ''}`}>{s.ready ? '已準備' : '未準備'}</span>
                    </span>
                    {isHost && s.bot && (
                      <button className="btn small danger" data-testid={`remove-bot-${i}`} onClick={() => room.removeBot(i)}>
                        移除
                      </button>
                    )}
                    {isHost && !s.bot && !s.connected && i !== me && (
                      <button className="btn small danger" onClick={() => room.kick(i)}>
                        移除
                      </button>
                    )}
                  </>
                ) : (
                  <span className="muted">空位</span>
                )}
              </li>
            );
          })}
        </ol>
        {seated === 2 && (
          <p className="note" data-testid="two-player-note">
            二人實驗模式：原版規則書為 3–6 人，2 人局是本站改編，起始手牌、補牌與手牌上限沿用 3–4 人規則，平衡未經試玩驗證。
          </p>
        )}
      </section>

      <section className="panel">
        {mine === null || me === null ? (
          seated >= MAX_SEATS ? (
            <p className="error" data-testid="room-full">
              房間已滿（4/4），你目前是觀戰者。
            </p>
          ) : (
            <>
            {lobby.account.status === 'verified' && (
              <button className="btn primary big" data-testid="join-with-account" disabled={joining} onClick={() => void joinWithAccount()}>
                以大廳帳號「{lobby.account.user.name}」入座
              </button>
            )}
            <form onSubmit={join} className="name-form">
              <label htmlFor="nick">暱稱（最多 {MAX_NAME_LENGTH} 字）</label>
              <div className="row">
                <input id="nick" value={name} maxLength={MAX_NAME_LENGTH} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
                <button className="btn primary" type="submit" disabled={!name.trim()}>
                  入座
                </button>
              </div>
            </form>
            </>
          )
        ) : (
          <div className="lobby-actions">
            <button className={`btn ${mine.ready ? '' : 'primary'}`} onClick={() => room.ready(!mine.ready)}>
              {mine.ready ? '取消準備' : '我準備好了'}
            </button>
            {isHost && seated < MAX_SEATS && (
              <button className="btn" data-testid="add-bot" onClick={room.addBot}>
                新增電腦玩家
              </button>
            )}
            {isHost && (
              <button className="btn primary" disabled={view.startBlocker !== null} onClick={room.start}>
                開始遊戲
              </button>
            )}
            <button className="btn" onClick={room.leave}>
              離開座位
            </button>
          </div>
        )}
        {isHost && seated < MAX_SEATS && (
          <p className="muted fine">電腦玩家由伺服器代為行動，永遠是已準備；開局前房主可按「移除」讓出座位。</p>
        )}
        <p className="muted" data-testid="start-blocker">
          {view.startBlocker ? `開始條件：${view.startBlocker}` : isHost ? '人數與準備都已就緒，可以開始。' : '等待房主開始。'}
        </p>
      </section>
    </main>
  );
}
