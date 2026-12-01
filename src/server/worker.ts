import { DurableObject } from 'cloudflare:workers';
import { cryptoRng } from '../shared/rng';
import { guardAsset } from './assets';
import { newRoomData, Room, type Conn, type ConnMeta, type RoomData } from './room';

export interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>;
  ASSETS: Fetcher;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const STORAGE_KEY = 'room';

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

function wrap(ws: WebSocket): Conn {
  return {
    get id() {
      return (ws.deserializeAttachment() as { id: string; meta: ConnMeta }).id;
    },
    getMeta: () => (ws.deserializeAttachment() as { id: string; meta: ConnMeta }).meta,
    setMeta: (meta) => {
      const att = ws.deserializeAttachment() as { id: string; meta: ConnMeta };
      ws.serializeAttachment({ id: att.id, meta });
    },
    send: (text) => {
      try {
        ws.send(text);
      } catch {
        // 連線已關閉時 send 會丟例外；close 事件會另外處理離線狀態。
      }
    },
    close: (code, reason) => {
      try {
        ws.close(code, reason);
      } catch {
        // 已關閉的連線不需再關。
      }
    },
  };
}

export class GameRoom extends DurableObject<Env> {
  private room: Room | null = null;

  private async load(): Promise<Room | null> {
    if (this.room) return this.room;
    const data = await this.ctx.storage.get<RoomData>(STORAGE_KEY);
    if (!data) return null;
    this.room = new Room(data, {
      conns: () => this.ctx.getWebSockets().map(wrap),
      save: (d) => {
        void this.ctx.storage.put(STORAGE_KEY, d);
        void this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
      },
      rng: cryptoRng(),
      now: () => Date.now(),
      newToken: () => crypto.randomUUID(),
      schedule: (fn, ms) => {
        setTimeout(fn, ms);
      },
    });
    this.room.resume();
    return this.room;
  }

  async create(code: string): Promise<boolean> {
    const existing = await this.ctx.storage.get<RoomData>(STORAGE_KEY);
    if (existing) return false;
    await this.ctx.storage.put(STORAGE_KEY, newRoomData(code));
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    return true;
  }

  async exists(): Promise<boolean> {
    return (await this.load()) !== null;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const room = await this.load();
    if (!room) return new Response('房間不存在或已過期', { status: 404 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID(), meta: { hello: false, seat: null } satisfies ConnMeta });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const room = await this.load();
    if (!room) return ws.close(4004, '房間不存在');
    if (typeof message !== 'string') return;
    room.handleMessage(wrap(ws), message);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const room = await this.load();
    room?.handleClose(wrap(ws));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
      return;
    }
    this.room = null;
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ ok: true });
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        if (await stub.create(code)) return json({ code }, 201);
      }
      return json({ error: '無法建立房間，請重試' }, 503);
    }
    const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch && request.method === 'GET') {
      const code = roomMatch[1].toUpperCase();
      if (!CODE_PATTERN.test(code)) return json({ error: '房號格式錯誤' }, 400);
      const exists = await env.ROOMS.get(env.ROOMS.idFromName(code)).exists();
      return exists ? json({ code }) : json({ error: '房間不存在或已過期' }, 404);
    }
    const wsMatch = url.pathname.match(/^\/ws\/([^/]+)$/);
    if (wsMatch) {
      const code = wsMatch[1].toUpperCase();
      if (!CODE_PATTERN.test(code)) return new Response('房號格式錯誤', { status: 400 });
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    return guardAsset(url.pathname, await env.ASSETS.fetch(request));
  },
} satisfies ExportedHandler<Env>;
