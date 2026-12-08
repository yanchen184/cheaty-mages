import { useCallback, useEffect, useState } from 'react';

/** 遊戲王大廳：統一帳號的登入頁、session 與票證都由它提供。 */
export const LOBBY_ORIGIN: string = import.meta.env.VITE_LOBBY_ORIGIN ?? 'https://game.yanchen.app';
const GAME_ID = 'cheaty-mages';

export interface LobbyUser {
  id: string;
  name: string;
}

interface LobbySdk {
  session(): Promise<{ user: LobbyUser | null }>;
  ticket(gameId: string): Promise<{ ticket: string }>;
  loginUrl(returnTo?: string): string;
  logout(): Promise<unknown>;
}

export type LobbyAccount =
  | { status: 'loading' }
  | { status: 'guest' }
  | { status: 'verified'; user: LobbyUser }
  | { status: 'error'; message: string };

let sdkPromise: Promise<LobbySdk> | null = null;

function loadSdk(): Promise<LobbySdk> {
  sdkPromise ??= (import(/* @vite-ignore */ `${LOBBY_ORIGIN}/sdk/yc-game-auth.js`) as Promise<LobbySdk>).catch((e: unknown) => {
    sdkPromise = null;
    throw e;
  });
  return sdkPromise;
}

/** 向大廳要一張給本遊戲的 5 分鐘票證；未登入大廳時丟出錯誤。 */
export async function lobbyTicket(): Promise<string> {
  const sdk = await loadSdk();
  return (await sdk.ticket(GAME_ID)).ticket;
}

/** 讀大廳 session，並把票證交給本遊戲伺服器驗證，回傳伺服器確認過的身分。 */
async function verifiedAccount(): Promise<LobbyAccount> {
  const sdk = await loadSdk();
  const { user } = await sdk.session();
  if (!user) return { status: 'guest' };
  const res = await fetch('/api/lobby/me', { headers: { authorization: `Bearer ${await lobbyTicket()}` } });
  const body = (await res.json().catch(() => ({}))) as { user?: LobbyUser; error?: string };
  if (!res.ok || !body.user) return { status: 'error', message: body.error ?? `伺服器驗證失敗（HTTP ${res.status}）` };
  return { status: 'verified', user: body.user };
}

export function useLobbyAccount() {
  const [account, setAccount] = useState<LobbyAccount>({ status: 'loading' });

  const refresh = useCallback(() => {
    setAccount({ status: 'loading' });
    verifiedAccount()
      .then(setAccount)
      .catch(() => setAccount({ status: 'error', message: '連不上遊戲王大廳' }));
  }, []);

  useEffect(refresh, [refresh]);

  const login = useCallback(() => {
    void loadSdk().then((sdk) => location.assign(sdk.loginUrl(location.href)));
  }, []);

  const logout = useCallback(() => {
    void loadSdk()
      .then((sdk) => sdk.logout())
      .finally(refresh);
  }, [refresh]);

  return { account, login, logout, refresh };
}
