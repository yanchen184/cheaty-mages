import { describe, expect, it } from 'vitest';
import { guardAsset } from '../src/server/assets';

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
