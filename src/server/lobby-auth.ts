/** 驗證遊戲王大廳（game.yanchen.app）簽發的 ES256 票證。 */

export const LOBBY_GAME_ID = 'cheaty-mages';
const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 30;
const TICKET_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_TICKET_LENGTH = 4096;

export interface LobbyUser {
  id: string;
  name: string;
}

export interface Jwk {
  kty: string;
  crv?: string;
  x?: string;
  y?: string;
  kid?: string;
}

export interface VerifyOptions {
  issuer: string;
  audience: string;
  keys(): Promise<Jwk[]>;
  nowSeconds(): number;
}

export class TicketError extends Error {}

function base64UrlDecode(part: string): Uint8Array<ArrayBuffer> {
  const binary = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // 落到下方統一錯誤。
  }
  throw new TicketError('票證格式錯誤');
}

async function importKey(jwk: Jwk): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
}

export async function verifyTicket(ticket: string, options: VerifyOptions): Promise<LobbyUser> {
  if (ticket.length > MAX_TICKET_LENGTH || !TICKET_PATTERN.test(ticket)) throw new TicketError('票證格式錯誤');
  const [headerPart, payloadPart, signaturePart] = ticket.split('.');
  const header = decodeJson(headerPart);
  if (header.alg !== 'ES256') throw new TicketError('票證演算法不符');

  const candidates = (await options.keys()).filter((k) => k.kty === 'EC' && k.crv === 'P-256' && (header.kid === undefined || k.kid === header.kid));
  if (candidates.length === 0) throw new TicketError('找不到對應的大廳公鑰');
  const data = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = base64UrlDecode(signaturePart);
  let valid = false;
  for (const jwk of candidates) {
    if (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(jwk), signature, data)) {
      valid = true;
      break;
    }
  }
  if (!valid) throw new TicketError('票證簽章無效');

  const payload = decodeJson(payloadPart);
  const now = options.nowSeconds();
  if (payload.iss !== options.issuer) throw new TicketError('票證簽發者不符');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(options.audience)) throw new TicketError('票證不是給這款遊戲的');
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_S < now) throw new TicketError('票證已過期');
  if (typeof payload.iat === 'number' && payload.iat - CLOCK_SKEW_S > now) throw new TicketError('票證時間無效');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new TicketError('票證缺少帳號');
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : '大廳玩家';
  return { id: payload.sub, name };
}

/** 以模組層快取取得大廳 JWKS；同一個 isolate 內 10 分鐘內共用。 */
export function jwksFetcher(lobbyOrigin: string, fetcher: typeof fetch = fetch): () => Promise<Jwk[]> {
  let cache: { at: number; keys: Jwk[] } | null = null;
  return async () => {
    if (cache && Date.now() - cache.at < JWKS_TTL_MS) return cache.keys;
    const res = await fetcher(`${lobbyOrigin}/.well-known/jwks.json`);
    if (!res.ok) throw new TicketError(`無法取得大廳公鑰（HTTP ${res.status}）`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const keys = Array.isArray(body.keys) ? body.keys : [];
    cache = { at: Date.now(), keys };
    return keys;
  };
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
