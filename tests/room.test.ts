import { describe, expect, it } from 'vitest';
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
  const conns: FakeConn[] = [];
  let saved: RoomData | null = null;
  let now = 0;
  let tokenN = 0;
  const room = new Room(newRoomData('ABCDEF'), {
    conns: () => conns.filter((c) => !c.closed),
    save: (d) => {
      saved = d;
    },
    rng: mulberry32(7),
    now: () => now,
    newToken: () => `tok${++tokenN}`,
  });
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
  return { room, open, send, disconnect, saved: () => saved, tick: (ms: number) => (now += ms) };
}

function seatPlayers(n: number) {
  const env = setup();
  const players = Array.from({ length: n }, (_, i) => {
    const c = env.open(`c${i}`);
    env.send(c, { t: 'hello' });
    env.send(c, { t: 'join', name: `P${i}` });
    return c;
  });
  return { ...env, players };
}

function startedTable(n = 4) {
  const env = seatPlayers(n);
  env.players.forEach((c) => env.send(c, { t: 'ready', ready: true }));
  env.send(env.players[0], { t: 'start' });
  return env;
}

describe('room', () => {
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
