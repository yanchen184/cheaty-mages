import { describe, expect, it } from 'vitest';
import { guardAsset, rangeAsset } from '../src/server/assets';

const html = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
const js = () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } });

describe('guardAsset', () => {
  it('hashed asset path answered with the SPA page becomes an uncached 404', async () => {
    const res = guardAsset('/assets/index-abc.js', html());
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toContain('text/plain');
  });

  it('real assets pass through untouched', () => {
    const original = js();
    expect(guardAsset('/assets/index-abc.js', original)).toBe(original);
  });

  it('the SPA fallback outside /assets/ is kept for client routes', () => {
    const original = html();
    expect(guardAsset('/r/ABCDEF', original)).toBe(original);
  });
});

describe('rangeAsset', () => {
  const body = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
  const mp4 = () => new Response(body, { headers: { 'content-type': 'video/mp4', etag: '"x"' } });
  const req = (range?: string) => new Request('https://ws.yanchen.app/media/a.mp4', range ? { headers: { range } } : {});

  it('closed range answers 206 with Content-Range and only those bytes', async () => {
    const res = await rangeAsset(req('bytes=10-19'), mp4());
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(res.headers.get('content-length')).toBe('10');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  it('open-ended and suffix ranges', async () => {
    expect((await rangeAsset(req('bytes=90-'), mp4())).headers.get('content-range')).toBe('bytes 90-99/100');
    expect((await rangeAsset(req('bytes=-5'), mp4())).headers.get('content-range')).toBe('bytes 95-99/100');
    expect((await rangeAsset(req('bytes=95-500'), mp4())).headers.get('content-range')).toBe('bytes 95-99/100');
  });

  it('range past the end answers 416', async () => {
    const res = await rangeAsset(req('bytes=100-'), mp4());
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */100');
  });

  it('no Range header keeps the full body and advertises Accept-Ranges', async () => {
    const res = await rangeAsset(req(), mp4());
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect((await res.arrayBuffer()).byteLength).toBe(100);
  });

  it('non-200 responses and multi-range requests pass through', async () => {
    const missing = new Response('nf', { status: 404 });
    expect(await rangeAsset(req('bytes=0-1'), missing)).toBe(missing);
    expect((await rangeAsset(req('bytes=0-1,5-6'), mp4())).status).toBe(200);
  });
});
