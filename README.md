# 詐賭巫師 Online

2–4 人瀏覽器連線桌遊：秘密下注鬥士，輪流施法暗中操盤，三場後比金幣。線上版：https://ws.yanchen.app

瀏覽器（React）⇄ WebSocket `/ws/<房號>` ⇄ Cloudflare Worker ⇄ Durable Object `GameRoom`（每房一個，SQLite 保存狀態）

![四人牌桌：自己在下，對手在左、上、右](docs/images/table-betting.png)

| 拖牌時對手看到牌背移動 | 施法後鬥士咒語區 | 手機寬度二人局 |
|---|---|---|
| ![拖牌提示](docs/images/table-drag-hint.png) | ![施法](docs/images/table-casting.png) | ![手機](docs/images/mobile-table.png) |

## 規則來源與限制

- 規則依 [AEG 英文規則書](https://tesera.ru/images/items/330114/CM-Rulebook.pdf)，細節與待查事項見 `cheaty-mages-spec.md`。
- **牌表為原創試作**（`src/shared/cards.ts`）：張數與原版相同（咒語 72／鬥士 10／裁判 8），但名稱、數值與文字並非原版。原版完整牌表尚未逐張核對，素材使用權也未確認。
- 2 人局標示為實驗模式。

## 本機執行

1. `npm ci`
2. `npm run build`
3. `npm run serve:local`，開啟 http://127.0.0.1:8787

## 測試

| 指令 | 內容 |
|---|---|
| `npm run typecheck` | 前端與 Worker 兩份 tsconfig |
| `npm test` | 規則引擎與房間協定（vitest） |
| `npm run e2e` | 自動 build 並啟動本機 wrangler dev，開四個瀏覽器 context 跑完整局 |
| `E2E_BASE_URL=https://ws.yanchen.app npm run e2e` | 同一組 E2E 打線上站 |

## 部署

| 項目 | 設定 |
|---|---|
| 網域 | `ws.yanchen.app`，Worker custom domain（`wrangler.toml`） |
| CI | `.github/workflows/ci.yml`：PR 與 push main 跑 typecheck、test、build、E2E |
| CD | `.github/workflows/deploy.yml`：main 的 CI 成功後 `npm run deploy`，再對線上站跑 health 與 E2E |
| Secrets | `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` |

手動部署：`CLOUDFLARE_API_TOKEN=<token> npm run deploy`

## 程式位置

| 路徑 | 內容 |
|---|---|
| `src/shared/engine.ts` | 規則引擎（純函式） |
| `src/shared/view.ts` | 依座位產生各自可見的狀態，隱藏他人下注號碼與覆蓋牌 |
| `src/server/room.ts` | 房間協定：入座、重連、重送去重、拖牌提示轉送 |
| `src/server/worker.ts` | Worker 路由與 Durable Object `GameRoom`（SQLite 保存、無連線 24 小時後清除） |
| `src/client/` | React 介面 |
| `tests/` | 單元測試 |
| `e2e/` | Playwright 多連線測試 |

## 驗收狀態（對照 `cheaty-mages-spec.md` 第 6 節）

| # | 條件 | 狀態 | 證據 |
|---|---|---|---|
| 1 | 四人座位左上右、2–4 人開局、第五人拒絕 | ✅ | E2E 四瀏覽器座位與座標斷言；`tests/engine.test.ts` 2/3/4 人開局 |
| 2 | 匿名拖牌提示、下注只公開數量、手牌上限 8 | ✅ | E2E 檢查其他玩家畫面與 WebSocket frames；單元測試 |
| 3 | 下注順序、未全員下注不得施法、賠率 | ✅ | 單元測試 |
| 4 | 非法行動拒絕、重送只生效一次、第三場付費禁咒 | ✅ | 單元測試 |
| 5 | 窺視與重連只得到自己有權看的資訊 | ✅ | 單元測試 |
| 6 | PASS、翻牌、魔力邊界、解除、退場、平手、排名 | ✅ | 單元測試（固定牌組） |
| 7 | 下注、施法、結算時各斷線重連 | ⚠️ 部分 | E2E 只實測施法階段斷線與 reload；下注、結算階段未逐一實測 |
| 8 | 真實瀏覽器完整局截圖、長暱稱、小螢幕、觸控與鍵盤、二人試玩 | ⚠️ 部分 | 完整局、長暱稱、390px 寬已截圖；觸控、鍵盤未驗；二人局未經真人試玩 |
| 9 | 號碼卡對齊鬥士、多張咒語可辨識、玩家咒語區 | ⚠️ 部分 | 鬥士多張咒語已截圖；玩家咒語區只有單元測試，未在瀏覽器截圖 |

## 未完成

- 原版完整牌表核對與素材授權。
- 全員鬥士退場時是否計入場次：規則書有歧義。引擎有 `allEjectedCountsAsRound` 選項，預設計入，介面尚未提供切換。
- 上表 ⚠️ 項目。
