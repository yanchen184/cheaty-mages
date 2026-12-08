import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, DragPhase, ServerMessage } from '../shared/protocol';
import type { GameAction } from '../shared/types';
import type { GameView } from '../shared/view';

export type ConnStatus = 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'kicked' | 'missing';

export interface DragHint {
  seat: number;
  phase: DragPhase;
  zone: string | null;
  at: number;
}

export interface RoomApi {
  status: ConnStatus;
  view: GameView | null;
  mySeat: number | null;
  error: string | null;
  pendingCount: number;
  dragHint: DragHint | null;
  clearError(): void;
  /** 大廳帳號已由伺服器驗證時的身分。 */
  identity: { id: string; name: string } | null;
  join(name: string, ticket?: string): void;
  leave(): void;
  kick(seat: number): void;
  addBot(): void;
  removeBot(seat: number): void;
  ready(ready: boolean): void;
  start(): void;
  rematch(): void;
  act(action: GameAction): void;
  drag(phase: DragPhase, zone: string | null): void;
  reclaim(): void;
}

/** 拖牌提示在沒有新事件時多久消失。 */
export const DRAG_HINT_TTL_MS = 2500;
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000];
/** 建立連線後這段時間內沒收到第一份 state，就關掉連線走重連流程。 */
const FIRST_STATE_TIMEOUT_MS = 8000;

const tokenKey = (code: string) => `cm-token-${code}`;

function readToken(code: string): string | undefined {
  try {
    return localStorage.getItem(tokenKey(code)) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeToken(code: string, token: string | null): void {
  try {
    if (token) localStorage.setItem(tokenKey(code), token);
    else localStorage.removeItem(tokenKey(code));
  } catch {
    // 無法使用 localStorage 時只是失去重連能力，對局本身照常進行。
  }
}

function newReqId(): string {
  return crypto.randomUUID().replaceAll('-', '');
}

export function useRoom(code: string): RoomApi {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [view, setView] = useState<GameView | null>(null);
  const [mySeat, setMySeat] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [dragHint, setDragHint] = useState<DragHint | null>(null);
  const [identity, setIdentity] = useState<{ id: string; name: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const pending = useRef(new Map<string, ClientMessage>());
  const viewRef = useRef<GameView | null>(null);
  const attempt = useRef(0);
  const stopped = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const watchdog = useRef<number | undefined>(undefined);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const connect = useCallback(() => {
    window.clearTimeout(timer.current);
    window.clearTimeout(watchdog.current);
    stopped.current = false;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/${code}`);
    wsRef.current = ws;
    setStatus(attempt.current === 0 ? 'connecting' : 'reconnecting');
    watchdog.current = window.setTimeout(() => {
      if (wsRef.current === ws) ws.close();
    }, FIRST_STATE_TIMEOUT_MS);

    ws.onopen = () => {
      attempt.current = 0;
      setStatus('open');
      ws.send(JSON.stringify({ t: 'hello', token: readToken(code) } satisfies ClientMessage));
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerMessage;
      switch (msg.t) {
        case 'welcome':
          setMySeat(msg.seat);
          if (msg.token) writeToken(code, msg.token);
          else if (msg.seat === null) writeToken(code, null);
          if (msg.seat !== null) {
            for (const m of pending.current.values()) ws.send(JSON.stringify(m));
          } else {
            pending.current.clear();
            setPendingCount(0);
          }
          break;
        case 'state':
          window.clearTimeout(watchdog.current);
          viewRef.current = msg.view;
          setView(msg.view);
          break;
        case 'ack':
          pending.current.delete(msg.reqId);
          setPendingCount(pending.current.size);
          if (!msg.ok) setError(msg.error ?? '動作被拒絕');
          break;
        case 'drag':
          setDragHint({ seat: msg.seat, phase: msg.phase, zone: msg.zone, at: Date.now() });
          break;
        case 'identity':
          setIdentity(msg.user);
          break;
        case 'error':
          setError(msg.message);
          break;
      }
    };

    ws.onclose = (ev) => {
      if (wsRef.current !== ws) return;
      window.clearTimeout(watchdog.current);
      wsRef.current = null;
      setDragHint(null);
      if (stopped.current) return;
      if (ev.code === 4001) {
        setStatus('replaced');
        return;
      }
      if (ev.code === 4002) {
        writeToken(code, null);
        setMySeat(null);
        setError(ev.reason || '已被房主移出座位');
      }
      if (ev.code === 4004) {
        setStatus('missing');
        return;
      }
      void fetch(`/api/rooms/${code}`)
        .then((r) => {
          if (r.status === 404) {
            setStatus('missing');
            return;
          }
          const delay = RECONNECT_DELAYS_MS[Math.min(attempt.current, RECONNECT_DELAYS_MS.length - 1)];
          attempt.current += 1;
          setStatus('reconnecting');
          timer.current = window.setTimeout(connect, delay);
        })
        .catch(() => {
          attempt.current += 1;
          setStatus('reconnecting');
          timer.current = window.setTimeout(connect, RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1]);
        });
    };
  }, [code]);

  useEffect(() => {
    connect();
    return () => {
      stopped.current = true;
      window.clearTimeout(timer.current);
      window.clearTimeout(watchdog.current);
      wsRef.current?.close(1000, 'leave page');
      wsRef.current = null;
    };
  }, [connect]);

  useEffect(() => {
    if (!dragHint) return;
    const t = window.setTimeout(() => setDragHint(null), DRAG_HINT_TTL_MS);
    return () => window.clearTimeout(t);
  }, [dragHint]);

  const act = useCallback(
    (action: GameAction) => {
      const msg: ClientMessage = { t: 'act', reqId: newReqId(), ver: viewRef.current?.version ?? 0, action };
      pending.current.set(msg.reqId, msg);
      setPendingCount(pending.current.size);
      send(msg);
    },
    [send],
  );

  return {
    status,
    view,
    mySeat,
    error,
    pendingCount,
    dragHint,
    clearError: () => setError(null),
    identity,
    join: (name, ticket) => send(ticket ? { t: 'join', name, ticket } : { t: 'join', name }),
    leave: () => send({ t: 'leave' }),
    kick: (seat) => send({ t: 'kick', seat }),
    addBot: () => send({ t: 'addBot' }),
    removeBot: (seat) => send({ t: 'removeBot', seat }),
    ready: (ready) => send({ t: 'ready', ready }),
    start: () => send({ t: 'start' }),
    rematch: () => send({ t: 'rematch' }),
    act,
    drag: (phase, zone) => send({ t: 'drag', phase, zone }),
    reclaim: () => {
      attempt.current = 0;
      connect();
    },
  };
}
