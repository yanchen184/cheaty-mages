import type { GameAction, Target } from './types';
import type { GameView } from './view';

export type DragPhase = 'lift' | 'move' | 'drop' | 'cancel';

export type ClientMessage =
  | { t: 'hello'; token?: string; name?: string }
  | { t: 'join'; name: string; ticket?: string }
  | { t: 'leave' }
  | { t: 'kick'; seat: number }
  | { t: 'addBot' }
  | { t: 'removeBot'; seat: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'start' }
  | { t: 'rematch' }
  | { t: 'act'; reqId: string; ver: number; action: GameAction }
  | { t: 'drag'; phase: DragPhase; zone: string | null };

export type ServerMessage =
  | { t: 'welcome'; seat: number | null; token: string | null }
  | { t: 'state'; view: GameView }
  | { t: 'ack'; reqId: string; ok: boolean; error?: string }
  | { t: 'drag'; seat: number; phase: DragPhase; zone: string | null }
  | { t: 'identity'; user: { id: string; name: string } }
  | { t: 'error'; message: string };

export const ZONE_PATTERN = /^(fighter-[0-4]|player-[0-3]|judge|table)$/;
const REQ_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGE_BYTES = 4096;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseAction(raw: unknown): GameAction | null {
  if (!isObj(raw) || typeof raw.type !== 'string') return null;
  switch (raw.type) {
    case 'bet':
      return Array.isArray(raw.fighters) ? { type: 'bet', fighters: raw.fighters as number[] } : null;
    case 'cast': {
      if (typeof raw.cardUid !== 'string' || !isObj(raw.target) || typeof raw.target.kind !== 'string') return null;
      return { type: 'cast', cardUid: raw.cardUid, target: raw.target as Target, payFoul: raw.payFoul === true };
    }
    case 'peek':
      return typeof raw.discardUid === 'string' && typeof raw.fighter === 'number'
        ? { type: 'peek', discardUid: raw.discardUid, fighter: raw.fighter }
        : null;
    case 'pass':
      return { type: 'pass' };
    case 'refresh':
      return Array.isArray(raw.discardUids) ? { type: 'refresh', discardUids: raw.discardUids as string[] } : null;
    default:
      return null;
  }
}

export function parseClientMessage(text: string): ClientMessage | null {
  if (text.length > MAX_MESSAGE_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || typeof raw.t !== 'string') return null;
  switch (raw.t) {
    case 'hello':
      return {
        t: 'hello',
        token: typeof raw.token === 'string' ? raw.token : undefined,
        name: typeof raw.name === 'string' ? raw.name : undefined,
      };
    case 'join':
      if (typeof raw.name !== 'string') return null;
      return typeof raw.ticket === 'string' ? { t: 'join', name: raw.name, ticket: raw.ticket } : { t: 'join', name: raw.name };
    case 'leave':
      return { t: 'leave' };
    case 'kick':
      return Number.isInteger(raw.seat) ? { t: 'kick', seat: raw.seat as number } : null;
    case 'addBot':
      return { t: 'addBot' };
    case 'removeBot':
      return Number.isInteger(raw.seat) ? { t: 'removeBot', seat: raw.seat as number } : null;
    case 'ready':
      return { t: 'ready', ready: raw.ready === true };
    case 'start':
      return { t: 'start' };
    case 'rematch':
      return { t: 'rematch' };
    case 'act': {
      if (typeof raw.reqId !== 'string' || !REQ_ID_PATTERN.test(raw.reqId) || !Number.isInteger(raw.ver)) return null;
      const action = parseAction(raw.action);
      return action ? { t: 'act', reqId: raw.reqId, ver: raw.ver as number, action } : null;
    }
    case 'drag': {
      if (raw.phase !== 'lift' && raw.phase !== 'move' && raw.phase !== 'drop' && raw.phase !== 'cancel') return null;
      const zone = typeof raw.zone === 'string' && ZONE_PATTERN.test(raw.zone) ? raw.zone : null;
      return { t: 'drag', phase: raw.phase, zone };
    }
    default:
      return null;
  }
}
