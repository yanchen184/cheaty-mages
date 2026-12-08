import { describe, expect, it } from 'vitest';
import { chooseBotAction } from '../src/shared/bot';
import { mulberry32 } from '../src/shared/rng';
import type { ServerMessage } from '../src/shared/protocol';
import { CLOSE_REPLACED, newRoomData, Room, type Conn, type ConnMeta, type RoomData } from '../src/server/room';

class FakeConn implements Conn {
  meta: ConnMeta = { hello: false, seat: null };
  inbox: ServerMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  constructor(readonly id: string) {}
  getMeta() {
    return this.meta;
  }
  setMeta(meta: ConnMeta) {
    this.meta = meta;
  }
  send(text: string) {
    this.inbox.push(JSON.parse(text) as ServerMessage);
  }
  close(code: number, reason: string) {
    this.closed = { code, reason };
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> {
    const found = [...this.inbox].reverse().find((m) => m.t === t);
    if (!found) throw new Error(`no ${t} message`);
    return found as Extract<ServerMessage, { t: T }>;
  }
}

function setup() {
  let conns: FakeConn[] = [];
  let saved: RoomData | null = null;
  let now = 0;
  let tokenN = 0;
  let timers: { at: number; fn: () => void }[] = [];
  const deps = {
    conns: () => conns.filter((c) => !c.closed),
    save: (d: RoomData) => {
      saved = d;
    },
    rng: mulberry32(7),
    now: () => now,
    newToken: () => `tok${++tokenN}`,
    schedule: (fn: () => void, ms: number) => {
      timers.push({ at: now + ms, fn });
    },
  };
  let room = new Room(newRoomData('ABCDEF'), deps);
  /** 推進假時鐘並依序執行到期的排程，回傳執行次數。 */
  const runTimers = (ms: number) => {
    const until = now + ms;
    let ran = 0;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > until) break;
      timers.shift();
      now = next.at;
      next.fn();
      ran += 1;
    }
    now = until;
    return ran;
  };
  const open = (id: string) => {
    const c = new FakeConn(id);
    conns.push(c);
    return c;
  };
  const send = (c: FakeConn, msg: object) => room.handleMessage(c, JSON.stringify(msg));
  const disconnect = (c: FakeConn) => {
    c.closed = { code: 1006, reason: '' };
    room.handleClose(c);
  };
  /**
   * 模擬 Durable Object 重新載入：從已保存的資料（經 JSON 序列化）建立新的 Room。
   * keepConns=false 表示行程重啟，連線與計時器全部消失且沒有 close 事件；true 表示休眠喚醒，連線仍在。
   */
  const restart = ({ keepConns }: { keepConns: boolean }) => {
    if (!saved) throw new Error('nothing saved');
    if (!keepConns) conns = [];
    timers = [];
    room = new Room(JSON.parse(JSON.stringify(saved)) as RoomData, deps);
    room.resume();
  };
  return {
    get room() {
      return room;
    },
    open,
    send,
    disconnect,
    restart,
    saved: () => saved,
    tick: (ms: number) => (now += ms),
    runTimers,
    pendingTimers: () => timers.length,
  };
}

function seatPlayers(n: number) {
  const env = setup();
  const players = Array.from({ length: n }, (_, i) => {
    const c = env.open(`c${i}`);
    env.send(c, { t: 'hello' });
    env.send(c, { t: 'join', name: `P${i}` });
    return c;
  });
  return Object.assign(env, { players });
}

function startedTable(n = 4) {
  const env = seatPlayers(n);
  env.players.forEach((c) => env.send(c, { t: 'ready', ready: true }));
  env.send(env.players[0], { t: 'start' });
  return env;
}

describe('room', () => {
  it('new rooms do not count all-ejected rounds', () => {
    expect(newRoomData('ABCDEF').state.options.allEjectedCountsAsRound).toBe(false);
  });

  it('requires hello and rejects malformed messages', () => {
    const { open, room } = setup();
    const c = open('x');
    room.handleMessage(c, 'not json');
    expect(c.last('error').message).toContain('無法解析');
    room.handleMessage(c, JSON.stringify({ t: 'join', name: 'A' }));
    expect(c.last('error').message).toContain('hello');
  });

  it('seats four, rejects a fifth who stays a spectator', () => {
    const { players, open, send, room } = seatPlayers(4);
    expect(players.map((p) => p.last('welcome').seat)).toEqual([0, 1, 2, 3]);
    const fifth = open('c4');
    send(fifth, { t: 'hello' });
    send(fifth, { t: 'join', name: 'P4' });
    expect(fifth.last('error').message).toContain('已滿');
    expect(fifth.meta.seat).toBeNull();
    expect(fifth.last('state').view.mySeat).toBeNull();
    expect(room.state.seats.filter(Boolean)).toHaveLength(4);
  });

  it('only the host can start; every client gets its own private view', () => {
    const env = seatPlayers(3);
    env.players.forEach((c) => env.send(c, { t: 'ready', ready: true }));
    env.send(env.players[1], { t: 'start' });
    expect(env.players[1].last('error').message).toContain('房主');
    env.send(env.players[0], { t: 'start' });
    for (const [i, c] of env.players.entries()) {
      const v = c.last('state').view;
      expect(v.phase).toBe('betting');
      expect(v.mySeat).toBe(i);
      expect(v.myHand).toHaveLength(8);
      const ownUids = new Set(v.myHand.map((h) => h.uid));
      for (const other of env.players.filter((o) => o !== c)) {
        for (const h of other.last('state').view.myHand) expect(ownUids.has(h.uid)).toBe(false);
      }
    }
  });

  it('never sends other players bet numbers over the wire before the reveal', () => {
    const env = startedTable(3);
    const turn = env.room.state.turnSeat;
    env.send(env.players[turn], { t: 'act', reqId: 'b1', ver: env.room.state.version, action: { type: 'bet', fighters: [3, 4] } });
    expect(env.players[turn].last('ack').ok).toBe(true);
    for (const c of env.players) {
      if (c === env.players[turn]) continue;
      const v = c.last('state').view;
      expect(v.seats[turn]!.betCount).toBe(2);
      const wire = JSON.stringify(c.inbox);
      expect(wire).not.toMatch(/"myBet":\[3,4\]/);
      expect(v.myBet).toBeNull();
    }
    expect(env.players[turn].last('state').view.myBet).toEqual([3, 4]);
  });

  it('dedupes a resent action by reqId', () => {
    const env = startedTable(2);
    const turn = env.room.state.turnSeat;
    const msg = { t: 'act', reqId: 'same', ver: env.room.state.version, action: { type: 'bet', fighters: [0] } };
    env.send(env.players[turn], msg);
    const versionAfter = env.room.state.version;
    env.send(env.players[turn], msg);
    expect(env.room.state.version).toBe(versionAfter);
    const acks = env.players[turn].inbox.filter((m) => m.t === 'ack');
    expect(acks).toEqual([
      { t: 'ack', reqId: 'same', ok: true },
      { t: 'ack', reqId: 'same', ok: true },
    ]);
  });

  it('pauses on disconnect and resumes when the token reconnects to the same seat', () => {
    const env = startedTable(3);
    const hand = env.players[1].last('state').view.myHand;
    const token = env.players[1].last('welcome').token!;
    env.disconnect(env.players[1]);
    expect(env.players[0].last('state').view.paused).toBe('P1');
    const turn = env.room.state.turnSeat;
    env.send(env.players[turn === 1 ? 0 : turn], { t: 'act', reqId: 'p1', ver: 0, action: { type: 'bet', fighters: [0] } });
    const blocked = env.players[turn === 1 ? 0 : turn].last('ack');
    expect(blocked.ok).toBe(false);

    const back = env.open('c1-again');
    env.send(back, { t: 'hello', token });
    expect(back.last('welcome').seat).toBe(1);
    const v = back.last('state').view;
    expect(v.paused).toBeNull();
    expect(v.myHand).toEqual(hand);
    expect(env.players[0].last('state').view.seats[1]!.connected).toBe(true);
  });

  it('a second tab with the same token replaces the first connection', () => {
    const env = startedTable(2);
    const token = env.players[0].last('welcome').token!;
    const tab2 = env.open('tab2');
    env.send(tab2, { t: 'hello', token });
    expect(env.players[0].closed?.code).toBe(CLOSE_REPLACED);
    expect(tab2.last('welcome').seat).toBe(0);
    env.room.handleClose(env.players[0]);
    expect(env.room.state.seats[0]!.connected).toBe(true);
  });

  it('an unknown token joins as spectator and cannot act', () => {
    const env = startedTable(2);
    const spy = env.open('spy');
    env.send(spy, { t: 'hello', token: 'forged' });
    expect(spy.last('welcome').seat).toBeNull();
    expect(spy.last('state').view.myHand).toEqual([]);
    env.send(spy, { t: 'act', reqId: 'x', ver: 0, action: { type: 'pass' } });
    expect(spy.last('error').message).toContain('入座');
    env.send(spy, { t: 'join', name: 'late' });
    expect(spy.last('error').message).toContain('已開始');
  });

  it('relays drag hints from the current caster only, rate limited, without card data', () => {
    const env = startedTable(2);
    let s = env.room.state;
    while (s.phase === 'betting') {
      env.send(env.players[s.turnSeat], { t: 'act', reqId: `b${s.version}`, ver: s.version, action: { type: 'bet', fighters: [0] } });
      s = env.room.state;
    }
    const caster = env.players[s.turnSeat];
    const other = env.players[1 - s.turnSeat];
    env.send(other, { t: 'drag', phase: 'lift', zone: null });
    expect(caster.inbox.some((m) => m.t === 'drag')).toBe(false);
    env.send(caster, { t: 'drag', phase: 'lift', zone: null, cardUid: 'c1', defId: 'titan' });
    for (let i = 0; i < 40; i++) env.send(caster, { t: 'drag', phase: 'move', zone: 'fighter-2' });
    env.send(caster, { t: 'drag', phase: 'move', zone: 'evil<script>' });
    const drags = other.inbox.filter((m) => m.t === 'drag');
    expect(drags.length).toBeLessThanOrEqual(20);
    expect(drags[0]).toEqual({ t: 'drag', seat: s.turnSeat, phase: 'lift', zone: null });
    expect(JSON.stringify(drags)).not.toMatch(/titan|c1|script/);
    env.tick(1000);
    env.send(caster, { t: 'drag', phase: 'drop', zone: 'fighter-2' });
    expect(other.last('drag')).toEqual({ t: 'drag', seat: s.turnSeat, phase: 'drop', zone: 'fighter-2' });
  });

  it('host can remove an offline seat in the lobby; its token stops working', () => {
    const env = seatPlayers(3);
    const token = env.players[2].last('welcome').token!;
    env.send(env.players[0], { t: 'kick', seat: 1 });
    expect(env.players[0].last('error').message).toContain('離線');
    env.disconnect(env.players[2]);
    env.send(env.players[1], { t: 'kick', seat: 2 });
    expect(env.players[1].last('error').message).toContain('房主');
    env.send(env.players[0], { t: 'kick', seat: 2 });
    expect(env.room.state.seats[2]).toBeNull();
    const back = env.open('back');
    env.send(back, { t: 'hello', token });
    expect(back.last('welcome').seat).toBeNull();
  });

  it('persists every state change', () => {
    const env = seatPlayers(2);
    expect(env.saved()?.state.seats.filter(Boolean)).toHaveLength(2);
    expect(Object.values(env.saved()!.tokens).sort()).toEqual([0, 1]);
  });
});

/** 真人玩家的最簡策略：下注 0 號、直接 PASS、刷新不棄牌。回傳是否送出了行動。 */
function humanMove(env: ReturnType<typeof seatPlayers>, c: FakeConn, seat: number): boolean {
  const s = env.room.state;
  const p = s.seats[seat]!;
  let action: object | null = null;
  if (s.phase === 'betting' && s.turnSeat === seat && p.bet === null) action = { type: 'bet', fighters: [0] };
  else if (s.phase === 'casting' && s.turnSeat === seat && !p.passed) action = { type: 'pass' };
  else if (s.phase === 'refresh' && !p.refreshed) action = { type: 'refresh', discardUids: [] };
  if (!action) return false;
  env.send(c, { t: 'act', reqId: `h${seat}v${s.version}`, ver: s.version, action });
  return true;
}

function playToEnd(env: ReturnType<typeof seatPlayers>, humans: number[]) {
  for (let i = 0; i < 2000 && env.room.state.phase !== 'finished'; i++) {
    const moved = humans.some((seat) => humanMove(env, env.players[seat], seat));
    if (!moved) env.runTimers(3000);
  }
}

describe('computer players', () => {
  it('only the host adds and removes bots in the lobby; bots are always ready', () => {
    const env = seatPlayers(2);
    env.send(env.players[1], { t: 'addBot' });
    expect(env.players[1].last('error').message).toContain('房主');
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'addBot' });
    const view = env.players[1].last('state').view;
    expect(view.seats.map((s) => s?.bot)).toEqual([false, false, true, true]);
    expect(view.seats[2]).toMatchObject({ name: '電腦 1', ready: true, connected: true });
    env.send(env.players[0], { t: 'addBot' });
    expect(env.players[0].last('error').message).toContain('已滿');
    env.send(env.players[0], { t: 'removeBot', seat: 1 });
    expect(env.players[0].last('error').message).toContain('不是電腦');
    env.send(env.players[0], { t: 'removeBot', seat: 2 });
    expect(env.room.state.seats[2]).toBeNull();
    env.send(env.players[0], { t: 'addBot' });
    expect(env.room.state.seats[2]?.name).toBe('電腦 1');
  });

  it('a lone human with bots cannot start until ready, then bots finish three rounds', () => {
    const env = seatPlayers(1);
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'start' });
    expect(env.players[0].last('error').message).toContain('準備');
    env.send(env.players[0], { t: 'ready', ready: true });
    env.send(env.players[0], { t: 'start' });
    expect(env.room.state.phase).toBe('betting');
    playToEnd(env, [0]);
    const view = env.players[0].last('state').view;
    expect(view.phase).toBe('finished');
    expect(view.round).toBe(3);
    expect(view.ranking).toHaveLength(4);
  });

  it('bot moves show lift and drop hints without card data, and never leak hidden bot info', () => {
    const env = seatPlayers(1);
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'ready', ready: true });
    env.send(env.players[0], { t: 'start' });
    playToEnd(env, [0]);
    const human = env.players[0];
    const drags = human.inbox.filter((m) => m.t === 'drag');
    const casts = env.room.state.log.filter((l) => l.text.startsWith('電腦 1'));
    expect(casts.length).toBeGreaterThan(0);
    for (const d of drags) {
      expect(Object.keys(d).sort()).toEqual(['phase', 'seat', 't', 'zone']);
      expect(d.seat).toBe(1);
    }
    for (const m of human.inbox) {
      if (m.t !== 'state' || m.view.phase === 'finished' || m.view.phase === 'lobby') continue;
      expect(m.view.mySeat).toBe(0);
      const botSpells = [...m.view.fighters.flatMap((f) => f.spells), ...(m.view.judge?.spells ?? [])].filter(
        (s) => s.ownerSeat === 1 && s.faceDown,
      );
      for (const s of botSpells) expect(Object.keys(s).sort()).toEqual(['faceDown', 'ownerSeat']);
      if (m.view.phase === 'betting' || m.view.phase === 'casting') expect(m.view.seats[1]!.handCount).toBeGreaterThanOrEqual(0);
    }
  });

  it('bots wait while a human is disconnected and resume after reconnect', () => {
    const env = seatPlayers(2);
    env.send(env.players[0], { t: 'addBot' });
    env.players.forEach((c) => env.send(c, { t: 'ready', ready: true }));
    env.send(env.players[0], { t: 'start' });
    const token = env.players[1].last('welcome').token!;
    env.disconnect(env.players[1]);
    const version = env.room.state.version;
    env.runTimers(30_000);
    expect(env.room.state.version).toBe(version);
    const back = env.open('back');
    env.send(back, { t: 'hello', token });
    env.players[1] = back;
    playToEnd(env, [0, 1]);
    expect(env.room.state.phase).toBe('finished');
  });

  it('a stale bot timer does nothing after the state moved on', () => {
    const env = seatPlayers(1);
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'ready', ready: true });
    env.send(env.players[0], { t: 'start' });
    for (let i = 0; i < 50 && env.room.state.seats[env.room.state.turnSeat]!.bot === false; i++) humanMove(env, env.players[0], 0);
    expect(env.room.state.seats[env.room.state.turnSeat]!.bot).toBe(true);
    expect(env.pendingTimers()).toBe(1);
    env.disconnect(env.players[0]);
    const version = env.room.state.version;
    env.runTimers(10_000);
    expect(env.room.state.version).toBe(version);
  });
});

type Env = ReturnType<typeof seatPlayers>;

/** 每位真人以自己收到的最新畫面決定合法行動（沿用電腦玩家策略，會施法、窺視與 PASS）。回傳是否送出了行動。 */
function viewMove(env: Env, seat: number, pick: ReturnType<typeof mulberry32>): boolean {
  const c = env.players[seat];
  const view = c.last('state').view;
  const action = chooseBotAction(view, pick);
  if (!action) return false;
  env.send(c, { t: 'act', reqId: `v${seat}x${view.version}`, ver: view.version, action });
  if (!c.last('ack').ok) env.send(c, { t: 'act', reqId: `p${seat}x${view.version}`, ver: view.version, action: { type: 'pass' } });
  return true;
}

/** 檢查一條連線收過的所有畫面：開牌前不含任何人的下注號碼，別人的覆蓋咒語只露出座位。 */
function expectNoLeak(c: FakeConn, seat: number) {
  for (const m of c.inbox) {
    if (m.t !== 'state' || m.view.mySeat !== seat) continue;
    const v = m.view;
    if (v.phase === 'betting' || v.phase === 'casting') {
      expect(v.lastResult).toBeNull();
      expect(JSON.stringify(v)).not.toContain('"bet":');
    }
    const placed = [...v.fighters.flatMap((f) => f.spells), ...(v.judge?.spells ?? []), ...v.seats.flatMap((p) => p?.zone ?? [])];
    for (const s of placed) {
      if (s.faceDown && s.ownerSeat !== seat) expect(Object.keys(s).sort()).toEqual(['faceDown', 'ownerSeat']);
    }
  }
}

describe('full games with reconnect and server restart', () => {
  it.each([2, 3, 4])('%i 人：完整三場，途中斷線重連、伺服器重啟後以憑證回座，全程不外洩下注與覆蓋牌', (n) => {
    const env = startedTable(n);
    const pick = mulberry32(100 + n);
    const tokens = env.players.map((c) => c.last('welcome').token!);
    let reconnected = false;
    let restarted = false;
    for (let i = 0; i < 3000 && env.room.state.phase !== 'finished'; i++) {
      const s = env.room.state;
      if (!reconnected && s.phase === 'casting') {
        const seat = s.turnSeat;
        env.disconnect(env.players[seat]);
        const other = env.players[(seat + 1) % n];
        env.send(other, { t: 'act', reqId: 'while-off', ver: s.version, action: { type: 'pass' } });
        expect(other.last('ack')).toMatchObject({ ok: false });
        const back = env.open(`re${seat}`);
        env.send(back, { t: 'hello', token: tokens[seat] });
        expect(back.last('welcome').seat).toBe(seat);
        env.players[seat] = back;
        reconnected = true;
      }
      if (!restarted && s.round === 2 && s.phase === 'casting') {
        const hands = s.seats.map((p) => p?.hand.map((h) => h.uid));
        env.restart({ keepConns: false });
        expect(env.room.state.seats.filter((p) => p && !p.connected)).toHaveLength(n);
        for (let seat = 0; seat < n; seat++) {
          const c = env.open(`boot${seat}`);
          env.send(c, { t: 'hello', token: tokens[seat] });
          expect(c.last('welcome').seat).toBe(seat);
          env.players[seat] = c;
          if (seat < n - 1) {
            const turn = env.room.state.turnSeat;
            env.send(env.players[Math.min(turn, seat)], { t: 'act', reqId: `early${seat}`, ver: 0, action: { type: 'pass' } });
            if (turn <= seat) expect(env.players[turn].last('ack')).toMatchObject({ ok: false, error: expect.stringContaining('暫停') });
          }
        }
        const after = env.room.state;
        expect(after.version).toBeGreaterThan(s.version);
        expect(after.seats.map((p) => p?.hand.map((h) => h.uid))).toEqual(hands);
        expect(env.players.map((c) => c.last('state').view.paused)).toEqual(Array(n).fill(null));
        restarted = true;
      }
      const seats = Array.from({ length: n }, (_, k) => k);
      if (!seats.some((seat) => viewMove(env, seat, pick))) throw new Error(`stuck at ${s.phase}`);
    }
    expect(reconnected && restarted).toBe(true);
    const final = env.players[0].last('state').view;
    expect(final.phase).toBe('finished');
    expect(final.round).toBe(3);
    expect(final.ranking).toHaveLength(n);
    const log = env.room.state.log.map((l) => l.text).join('\n');
    expect(log).toMatch(/施放|覆蓋咒語/);
    env.players.forEach((c, seat) => expectNoLeak(c, seat));
  });

  it('伺服器重啟後電腦玩家等真人回座才接續，之後跑完整局', () => {
    const env = seatPlayers(1);
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'ready', ready: true });
    env.send(env.players[0], { t: 'start' });
    const token = env.players[0].last('welcome').token!;
    for (let i = 0; i < 50 && !env.room.state.seats[env.room.state.turnSeat]!.bot; i++) humanMove(env, env.players[0], 0);
    expect(env.room.state.seats[env.room.state.turnSeat]!.bot).toBe(true);
    env.restart({ keepConns: false });
    const version = env.room.state.version;
    env.runTimers(30_000);
    expect(env.room.state.version).toBe(version);
    const back = env.open('back');
    env.send(back, { t: 'hello', token });
    env.players[0] = back;
    playToEnd(env, [0]);
    expect(env.room.state.phase).toBe('finished');
  });

  it('休眠喚醒（連線仍在）時不把在線玩家標成離線，電腦玩家照常接續', () => {
    const env = seatPlayers(1);
    env.send(env.players[0], { t: 'addBot' });
    env.send(env.players[0], { t: 'ready', ready: true });
    env.send(env.players[0], { t: 'start' });
    const version = env.room.state.version;
    env.restart({ keepConns: true });
    expect(env.room.state.version).toBe(version);
    expect(env.room.state.seats[0]!.connected).toBe(true);
    playToEnd(env, [0]);
    expect(env.room.state.phase).toBe('finished');
  });
});

describe('Room 大廳帳號入座', () => {
  it('以伺服器驗證過的名稱入座並回傳身分', () => {
    const env = setup();
    const c = env.open('c0');
    env.send(c, { t: 'hello' });
    env.room.handleVerifiedJoin(c, { id: 'u_1', name: '尊上' });
    expect(c.meta.seat).not.toBeNull();
    expect(c.last('identity').user).toEqual({ id: 'u_1', name: '尊上' });
  });

  it('名稱超過座位上限仍可入座，身分保留原名', () => {
    const env = setup();
    const c = env.open('c0');
    env.send(c, { t: 'hello' });
    env.room.handleVerifiedJoin(c, { id: 'u_1', name: '很'.repeat(50) });
    expect(c.last('identity').user.name).toBe('很'.repeat(50));
    expect(c.meta.seat).not.toBeNull();
  });

  it('沒送 hello 就拒絕', () => {
    const env = setup();
    const c = env.open('c0');
    env.room.handleVerifiedJoin(c, { id: 'u_1', name: '尊上' });
    expect(c.meta.seat).toBeNull();
    expect(c.last('error').message).toBe('請先送 hello');
    expect(c.inbox.some((m) => m.t === 'identity')).toBe(false);
  });
});
