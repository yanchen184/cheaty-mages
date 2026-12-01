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
