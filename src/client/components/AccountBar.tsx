import type { LobbyAccount } from '../lobbyAccount';

interface Props {
  account: LobbyAccount;
  onLogin(): void;
  onLogout(): void;
}

/** 遊戲王大廳統一帳號的狀態列；「已驗證」代表本遊戲伺服器驗過大廳票證。 */
export function AccountBar({ account, onLogin, onLogout }: Props) {
  return (
    <div className="account-bar" data-testid="lobby-account" data-status={account.status}>
      {account.status === 'loading' && <span className="muted">正在確認遊戲王大廳帳號…</span>}
      {account.status === 'guest' && (
        <>
          <span className="muted">尚未登入遊戲王大廳，目前以訪客暱稱遊玩。</span>
          <button className="btn small primary" onClick={onLogin}>
            用大廳帳號登入
          </button>
        </>
      )}
      {account.status === 'verified' && (
        <>
          <span>
            大廳帳號 <b data-testid="lobby-account-name">{account.user.name}</b>
            <span className="account-badge">伺服器已驗證</span>
          </span>
          <button className="btn small" onClick={onLogout}>
            登出
          </button>
        </>
      )}
      {account.status === 'error' && <span className="error">{account.message}</span>}
    </div>
  );
}
