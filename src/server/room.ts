import { chooseBotAction, dropZoneFor } from '../shared/bot';
import {
  addBot,
  applyAction,
  createGame,
  joinSeat,
  leaveSeat,
  pausedBy,
  rematch,
  removeBot,
  setConnected,
  setReady,
  startGame,
} from '../shared/engine';
import { parseClientMessage, type ClientMessage, type DragPhase, type ServerMessage } from '../shared/protocol';
import { MAX_NAME_LENGTH, type EngineResult, type GameAction, type GameState, type Rng } from '../shared/types';
import { viewFor } from '../shared/view';

export interface ConnMeta {
  hello: boolean;
  seat: number | null;
}

/** 一條 WebSocket 連線的抽象；meta 需在休眠喚醒後仍可取回。 */
export interface Conn {
  readonly id: string;
  getMeta(): ConnMeta;
  setMeta(meta: ConnMeta): void;
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface AckRecord {
  reqId: string;
  ok: boolean;
  error?: string;
}

export interface RoomData {
  code: string;
  state: GameState;
  tokens: Record<string, number>;
  acks: Record<string, AckRecord[]>;
}

export interface RoomDeps {
  conns(): Conn[];
  save(data: RoomData): void;
  rng: Rng;
  now(): number;
  newToken(): string;
  /** 延遲執行；電腦玩家的思考與出牌動畫靠它排程。 */
  schedule(fn: () => void, ms: number): void;
}

export const ACK_HISTORY = 50;
export const BOT_THINK_MS = 1200;
export const BOT_DRAG_MS = 700;
export const DRAG_LIMIT_PER_SECOND = 20;
export const CLOSE_REPLACED = 4001;
export const CLOSE_KICKED = 4002;

export function newRoomData(code: string): RoomData {
  return { code, state: createGame(), tokens: {}, acks: {} };
}

export class Room {
  private data: RoomData;
  private readonly deps: RoomDeps;
  private readonly dragWindows = new Map<string, { start: number; count: number }>();
  /** 已排程電腦玩家行動時的狀態版本；狀態改變後舊排程自動作廢。 */
  private botPendingVersion: number | null = null;

  constructor(data: RoomData, deps: RoomDeps) {
    this.data = data;
    this.deps = deps;
  }

  /**
   * 從儲存載入後呼叫。保存的在線旗標可能已過時（行程重啟時連線全斷且沒有 close 事件），
   * 依目前實際連線重新標記真人座位，再接續電腦玩家尚未完成的行動。
   */
  resume(): void {
    const live = new Set(this.deps.conns().map((c) => c.getMeta().seat));
    let state = this.data.state;
    for (const p of state.seats) {
      if (!p || p.bot || !p.connected || live.has(p.seat)) continue;
      const r = setConnected(state, p.seat, false);
      if (r.ok) state = r.state;
    }
    if (state !== this.data.state) this.apply({ ok: true, state });
    else this.scheduleBots();
  }

  get state(): GameState {
    return this.data.state;
  }

  handleMessage(conn: Conn, text: string): void {
    const msg = parseClientMessage(text);
    if (!msg) {
      this.send(conn, { t: 'error', message: '無法解析的訊息' });
      return;
    }
    const meta = conn.getMeta();
    if (msg.t !== 'hello' && !meta.hello) {
      this.send(conn, { t: 'error', message: '請先送 hello' });
      return;
    }
    this.dispatch(conn, meta, msg);
  }

  /** 大廳票證已由伺服器驗證後入座：暱稱用大廳帳號的名稱，不採用客戶端送來的值。 */
  handleVerifiedJoin(conn: Conn, user: { id: string; name: string }): void {
    const meta = conn.getMeta();
    if (!meta.hello) {
      this.send(conn, { t: 'error', message: '請先送 hello' });
      return;
    }
    this.join(conn, meta, [...user.name].slice(0, MAX_NAME_LENGTH).join(''));
    if (conn.getMeta().seat !== null) this.send(conn, { t: 'identity', user });
  }

  handleClose(conn: Conn): void {
    const { seat } = conn.getMeta();
    this.dragWindows.delete(conn.id);
    if (seat === null) return;
    const stillOpen = this.deps.conns().some((c) => c.id !== conn.id && c.getMeta().seat === seat);
    if (stillOpen || !this.data.state.seats[seat]) return;
    this.apply(setConnected(this.data.state, seat, false));
  }

  private dispatch(conn: Conn, meta: ConnMeta, msg: ClientMessage): void {
    switch (msg.t) {
      case 'hello':
        return this.hello(conn, msg.token);
      case 'join':
        return this.join(conn, meta, msg.name);
      case 'leave':
        return this.leave(conn, meta);
      case 'kick':
        return this.kick(conn, meta, msg.seat);
      case 'addBot':
        return this.seated(conn, meta, (seat) => this.applyOrError(conn, addBot(this.data.state, seat)));
      case 'removeBot':
        return this.seated(conn, meta, (seat) => {
          const r = removeBot(this.data.state, seat, msg.seat);
          if (r.ok) this.releaseSeat(msg.seat);
          this.applyOrError(conn, r);
        });
      case 'ready':
        return this.seated(conn, meta, (seat) => this.applyOrError(conn, setReady(this.data.state, seat, msg.ready)));
      case 'start':
        return this.seated(conn, meta, (seat) => this.applyOrError(conn, startGame(this.data.state, seat, this.deps.rng)));
      case 'rematch':
        return this.seated(conn, meta, (seat) => this.applyOrError(conn, rematch(this.data.state, seat)));
      case 'act':
        return this.seated(conn, meta, (seat) => this.act(conn, seat, msg.reqId, msg.action));
      case 'drag':
        return this.seated(conn, meta, (seat) => this.drag(conn, seat, msg.phase, msg.zone));
    }
  }

  private hello(conn: Conn, token: string | undefined): void {
    const seat = token !== undefined && Object.hasOwn(this.data.tokens, token) ? this.data.tokens[token] : undefined;
    if (seat === undefined || !this.data.state.seats[seat]) {
      conn.setMeta({ hello: true, seat: null });
      this.send(conn, { t: 'welcome', seat: null, token: null });
      this.send(conn, { t: 'state', view: viewFor(this.data.state, null) });
      return;
    }
    for (const other of this.deps.conns()) {
      if (other.id !== conn.id && other.getMeta().seat === seat) {
        other.setMeta({ hello: true, seat: null });
        other.close(CLOSE_REPLACED, '此座位已在其他分頁連線');
      }
    }
    conn.setMeta({ hello: true, seat });
    this.send(conn, { t: 'welcome', seat, token: token ?? null });
    const r = setConnected(this.data.state, seat, true);
    if (r.ok && r.state !== this.data.state) this.apply(r);
    else this.send(conn, { t: 'state', view: viewFor(this.data.state, seat) });
  }

  private join(conn: Conn, meta: ConnMeta, name: string): void {
    if (meta.seat !== null) {
      this.send(conn, { t: 'error', message: '你已經在座位上' });
      return;
    }
    const r = joinSeat(this.data.state, name);
    if (!r.ok) {
      this.send(conn, { t: 'error', message: r.error });
      return;
    }
    const token = this.deps.newToken();
    this.data = { ...this.data, tokens: { ...this.data.tokens, [token]: r.seat } };
    conn.setMeta({ hello: true, seat: r.seat });
    this.send(conn, { t: 'welcome', seat: r.seat, token });
    this.apply({ ok: true, state: r.state });
  }

  private leave(conn: Conn, meta: ConnMeta): void {
    if (meta.seat === null) return;
    const seat = meta.seat;
    const r = leaveSeat(this.data.state, seat);
    if (!r.ok) {
      this.send(conn, { t: 'error', message: r.error });
      return;
    }
    this.releaseSeat(seat);
    conn.setMeta({ hello: true, seat: null });
    this.send(conn, { t: 'welcome', seat: null, token: null });
    this.apply(r);
  }

  private kick(conn: Conn, meta: ConnMeta, target: number): void {
    const s = this.data.state;
    if (meta.seat === null || s.hostSeat !== meta.seat) return this.send(conn, { t: 'error', message: '只有房主能移除座位' });
    if (target === meta.seat) return this.send(conn, { t: 'error', message: '不能移除自己' });
    const p = s.seats[target];
    if (!p) return this.send(conn, { t: 'error', message: '座位是空的' });
    if (p.connected) return this.send(conn, { t: 'error', message: '只能移除已離線的座位' });
    const r = leaveSeat(s, target);
    if (!r.ok) return this.send(conn, { t: 'error', message: r.error });
    this.releaseSeat(target);
    for (const other of this.deps.conns()) {
      if (other.getMeta().seat === target) {
        other.setMeta({ hello: true, seat: null });
        other.close(CLOSE_KICKED, '已被房主移出座位');
      }
    }
    this.apply(r);
  }

  private act(conn: Conn, seat: number, reqId: string, action: Parameters<typeof applyAction>[2]): void {
    const key = String(seat);
    const history = this.data.acks[key] ?? [];
    const previous = history.find((a) => a.reqId === reqId);
    if (previous) {
      this.send(conn, { t: 'ack', ...previous });
      this.send(conn, { t: 'state', view: viewFor(this.data.state, seat) });
      return;
    }
    const r = applyAction(this.data.state, seat, action, this.deps.rng);
    const record: AckRecord = r.ok ? { reqId, ok: true } : { reqId, ok: false, error: r.error };
    this.data = { ...this.data, acks: { ...this.data.acks, [key]: [...history, record].slice(-ACK_HISTORY) } };
    this.send(conn, { t: 'ack', ...record });
    if (r.ok) this.apply(r);
    else this.deps.save(this.data);
  }

  private drag(conn: Conn, seat: number, phase: 'lift' | 'move' | 'drop' | 'cancel', zone: string | null): void {
    const s = this.data.state;
    if (s.phase !== 'casting' || s.turnSeat !== seat) return;
    const now = this.deps.now();
    const win = this.dragWindows.get(conn.id);
    if (!win || now - win.start >= 1000) {
      this.dragWindows.set(conn.id, { start: now, count: 1 });
    } else if (win.count >= DRAG_LIMIT_PER_SECOND && phase === 'move') {
      return;
    } else {
      this.dragWindows.set(conn.id, { start: win.start, count: win.count + 1 });
    }
    this.broadcastDrag(seat, phase, zone, conn.id);
  }

  private broadcastDrag(seat: number, phase: DragPhase, zone: string | null, exceptConnId?: string): void {
    const text = JSON.stringify({ t: 'drag', seat, phase, zone } satisfies ServerMessage);
    for (const other of this.deps.conns()) {
      if (other.id !== exceptConnId && other.getMeta().hello) other.send(text);
    }
  }

  /** 目前輪到行動的電腦玩家座位；沒有則回傳 null。 */
  private botToAct(): number | null {
    const s = this.data.state;
    if (pausedBy(s)) return null;
    if (s.phase === 'betting' || s.phase === 'casting') return s.seats[s.turnSeat]?.bot ? s.turnSeat : null;
    if (s.phase === 'refresh') {
      const bot = s.seats.find((p) => p?.bot && !p.refreshed);
      return bot ? bot.seat : null;
    }
    return null;
  }

  private scheduleBots(): void {
    const version = this.data.state.version;
    if (this.botPendingVersion === version || this.botToAct() === null) return;
    this.botPendingVersion = version;
    this.deps.schedule(() => this.botStep(version), BOT_THINK_MS);
  }

  private botStep(version: number): void {
    if (this.data.state.version !== version) return;
    const seat = this.botToAct();
    if (seat === null) return;
    const view = viewFor(this.data.state, seat);
    const action = chooseBotAction(view, this.deps.rng);
    if (!action) return;
    const zone = dropZoneFor(action, view);
    if (zone === null) {
      this.applyBot(seat, action);
      return;
    }
    this.broadcastDrag(seat, 'lift', null);
    this.broadcastDrag(seat, 'move', zone);
    this.deps.schedule(() => {
      if (this.data.state.version !== version) {
        this.broadcastDrag(seat, 'cancel', null);
        return;
      }
      this.broadcastDrag(seat, 'drop', zone);
      this.applyBot(seat, action);
    }, BOT_DRAG_MS);
  }

  /** 引擎拒絕時改走一定合法的保底動作，確保電腦玩家的回合會結束。 */
  private applyBot(seat: number, action: GameAction): void {
    const state = this.data.state;
    const r = applyAction(state, seat, action, this.deps.rng);
    if (r.ok) return this.apply(r);
    const fallback: GameAction =
      state.phase === 'casting' ? { type: 'pass' } : state.phase === 'refresh' ? { type: 'refresh', discardUids: [] } : { type: 'bet', fighters: [0] };
    this.apply(applyAction(state, seat, fallback, this.deps.rng));
  }

  private seated(conn: Conn, meta: ConnMeta, fn: (seat: number) => void): void {
    if (meta.seat === null || !this.data.state.seats[meta.seat]) {
      this.send(conn, { t: 'error', message: '你還沒有入座' });
      return;
    }
    fn(meta.seat);
  }

  private releaseSeat(seat: number): void {
    const tokens = Object.fromEntries(Object.entries(this.data.tokens).filter(([, s]) => s !== seat));
    const acks = Object.fromEntries(Object.entries(this.data.acks).filter(([s]) => s !== String(seat)));
    this.data = { ...this.data, tokens, acks };
  }

  private applyOrError(conn: Conn, r: EngineResult): void {
    if (!r.ok) {
      this.send(conn, { t: 'error', message: r.error });
      return;
    }
    this.apply(r);
  }

  private apply(r: EngineResult): void {
    if (!r.ok) return;
    this.data = { ...this.data, state: r.state };
    this.deps.save(this.data);
    this.broadcast();
    this.scheduleBots();
  }

  private broadcast(): void {
    for (const conn of this.deps.conns()) {
      const meta = conn.getMeta();
      if (meta.hello) this.send(conn, { t: 'state', view: viewFor(this.data.state, meta.seat) });
    }
  }

  private send(conn: Conn, msg: ServerMessage): void {
    conn.send(JSON.stringify(msg));
  }
}
