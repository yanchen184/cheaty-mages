import { beforeAll, describe, expect, it } from 'vitest';
import { bearerToken, jwksFetcher, type Jwk, TicketError, verifyTicket, type VerifyOptions } from '../src/server/lobby-auth';

const ISSUER = 'https://game.yanchen.app';
const AUD = 'cheaty-mages';
const NOW = 1_800_000_000;

let signingKey: CryptoKey;
let publicJwk: Jwk;
let otherKey: CryptoKey;

function b64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const encodeJson = (v: object) => b64url(new TextEncoder().encode(JSON.stringify(v)));

async function sign(payload: object, opts: { key?: CryptoKey; header?: object } = {}): Promise<string> {
  const head = encodeJson(opts.header ?? { alg: 'ES256', typ: 'JWT', kid: 'k1' });
  const body = encodeJson(payload);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, opts.key ?? signingKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

const goodPayload = () => ({ iss: ISSUER, sub: 'u_123', aud: AUD, name: '尊上', iat: NOW - 10, exp: NOW + 290 });

function options(keys: Jwk[] = [publicJwk], now = NOW): VerifyOptions {
  return { issuer: ISSUER, audience: AUD, keys: async () => keys, nowSeconds: () => now };
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  signingKey = pair.privateKey;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  publicJwk = { kty: jwk.kty!, crv: jwk.crv, x: jwk.x, y: jwk.y, kid: 'k1' };
  const other = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  otherKey = other.privateKey;
});

describe('verifyTicket', () => {
  it('回傳票證內的帳號與名稱', async () => {
    await expect(verifyTicket(await sign(goodPayload()), options())).resolves.toEqual({ id: 'u_123', name: '尊上' });
  });

  it('名稱空白時用預設名稱', async () => {
    const user = await verifyTicket(await sign({ ...goodPayload(), name: '  ' }), options());
    expect(user.name).toBe('大廳玩家');
  });

  it('aud 為陣列時只要包含本遊戲即可', async () => {
    await expect(verifyTicket(await sign({ ...goodPayload(), aud: ['j7', AUD] }), options())).resolves.toMatchObject({ id: 'u_123' });
  });

  const rejects = async (ticket: string, message: string, opts = options()) => {
    const err = await verifyTicket(ticket, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TicketError);
    expect((err as Error).message).toBe(message);
  };

  it('拒絕給其他遊戲的票證', async () => rejects(await sign({ ...goodPayload(), aud: 'j7' }), '票證不是給這款遊戲的'));
  it('拒絕其他簽發者', async () => rejects(await sign({ ...goodPayload(), iss: 'https://evil.example' }), '票證簽發者不符'));
  it('拒絕過期票證（超過 30 秒容許誤差）', async () => rejects(await sign({ ...goodPayload(), exp: NOW - 31 }), '票證已過期'));
  it('接受 30 秒內的時鐘誤差', async () => {
    await expect(verifyTicket(await sign({ ...goodPayload(), exp: NOW - 29 }), options())).resolves.toMatchObject({ id: 'u_123' });
  });
  it('拒絕未來簽發的票證', async () => rejects(await sign({ ...goodPayload(), iat: NOW + 120 }), '票證時間無效'));
  it('拒絕沒有 sub 的票證', async () => rejects(await sign({ ...goodPayload(), sub: '' }), '票證缺少帳號'));
  it('拒絕其他金鑰簽的票證', async () => rejects(await sign(goodPayload(), { key: otherKey }), '票證簽章無效'));

  it('拒絕竄改過內容的票證', async () => {
    const [h, , s] = (await sign(goodPayload())).split('.');
    await rejects(`${h}.${encodeJson({ ...goodPayload(), sub: 'u_admin' })}.${s}`, '票證簽章無效');
  });

  it('拒絕 kid 對不上的票證', async () =>
    rejects(await sign(goodPayload(), { header: { alg: 'ES256', typ: 'JWT', kid: 'k2' } }), '找不到對應的大廳公鑰'));
  it('拒絕非 ES256 演算法', async () =>
    rejects(await sign(goodPayload(), { header: { alg: 'none', typ: 'JWT', kid: 'k1' } }), '票證演算法不符'));
  it('拒絕格式錯誤的字串', async () => rejects('not-a-jwt', '票證格式錯誤'));
  it('拒絕超長票證', async () => rejects(`${'a'.repeat(4000)}.${'b'.repeat(100)}.c`, '票證格式錯誤'));
  it('拒絕標頭不是 JSON 的票證', async () => rejects(`${b64url(new TextEncoder().encode('xx'))}.e30.abc`, '票證格式錯誤'));
});

describe('jwksFetcher', () => {
  it('取一次後快取', async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      return new Response(JSON.stringify({ keys: [{ kty: 'EC', crv: 'P-256', kid: 'k1' }] }));
    }) as unknown as typeof fetch;
    const keys = jwksFetcher(ISSUER, fetcher);
    await keys();
    await expect(keys()).resolves.toHaveLength(1);
    expect(calls).toBe(1);
  });

  it('大廳回錯誤時丟出 TicketError', async () => {
    const fetcher = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    await expect(jwksFetcher(ISSUER, fetcher)()).rejects.toThrow('無法取得大廳公鑰（HTTP 503）');
  });
});

describe('bearerToken', () => {
  it('讀出 Bearer 票證', () => {
    expect(bearerToken(new Request('https://x', { headers: { authorization: 'Bearer abc.def.ghi' } }))).toBe('abc.def.ghi');
  });
  it('沒有標頭時回 null', () => {
    expect(bearerToken(new Request('https://x'))).toBeNull();
  });
});
