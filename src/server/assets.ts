/**
 * `/assets/` 下只放 Vite 產生的帶雜湊檔案。資產層找不到檔案時會依 SPA 設定回 index.html，
 * 這裡改回不可快取的 404，避免瀏覽器把 HTML 當成 JS/CSS 載入、也避免快取住錯誤內容。
 */
export function guardAsset(pathname: string, res: Response): Response {
  if (!pathname.startsWith('/assets/')) return res;
  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  return new Response('asset not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** 解析單一 `bytes=` 範圍；多段範圍或格式不符回 null（照整檔回應）。 */
function parseRange(header: string, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  if (start >= size) return 'unsatisfiable';
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  return end < start ? null : { start, end };
}

/**
 * 資產層對 Range 請求一律回 200 整檔；Safari 播放 `<video>` 需要 206，所以 `/media/` 由這裡切出範圍。
 */
export async function rangeAsset(request: Request, res: Response): Promise<Response> {
  if (res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.set('accept-ranges', 'bytes');
  const header = request.headers.get('range');
  if (!header) return new Response(res.body, { status: 200, headers });
  const body = await res.arrayBuffer();
  const range = parseRange(header, body.byteLength);
  if (range === null) return new Response(body, { status: 200, headers });
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${body.byteLength}` } });
  }
  headers.set('content-range', `bytes ${range.start}-${range.end}/${body.byteLength}`);
  headers.set('content-length', String(range.end - range.start + 1));
  return new Response(body.slice(range.start, range.end + 1), { status: 206, headers });
}
