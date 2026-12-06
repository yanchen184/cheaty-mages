# 遊戲王大廳帳號實測（本機）

2026-12-06，`node scripts/lobby-sso-roundtrip.mjs`，11/11 通過（`docs/screenshots/lobby-sso/results.json`）。

| 環境 | 位置 |
|------|------|
| 大廳 | game-lobby `feat/lobby`，`npm run dev`，http://localhost:8787，本機 Durable Object |
| 詐賭巫師 | 本分支，`wrangler dev --local`，http://localhost:8788，`LOBBY_ORIGIN=http://localhost:8787` |

未寫入正式站資料：帳號建在本機 `.wrangler/state` 的 SQLite。

## 流程

| # | 步驟 | 結果 | 截圖 |
|---|------|------|------|
| 1 | 未登入開遊戲 | 帳號列顯示訪客與「用大廳帳號登入」 | ![](screenshots/lobby-sso/01-game-guest.png) |
| 2 | 按登入，轉到大廳註冊 | 網址 `localhost:8787/login?return=…` | ![](screenshots/lobby-sso/02-lobby-register.png) |
| 3 | 註冊完成 | 大廳 `/api/session` 回 `尊上測試` | ![](screenshots/lobby-sso/03-lobby-signed-in.png) |
| 4 | 回遊戲 | `GET /api/lobby/me` 回 `{user:{id,name:"尊上測試"}, issuer:"http://localhost:8787"}`，帳號列「伺服器已驗證」 | ![](screenshots/lobby-sso/04-game-verified.png) |
| 5 | 建房 | 出現「以大廳帳號「尊上測試」入座」 | ![](screenshots/lobby-sso/05-room-before-join.png) |
| 6 | 入座 | WebSocket join 帶票證，伺服器驗章後以帳號名入座並回 `identity` | ![](screenshots/lobby-sso/06-room-seated-verified.png) |
| 7 | 手機 390 寬，同帳號另開分頁 | 帳號列與入座鈕不破版 | ![](screenshots/lobby-sso/07-mobile-room-verified.png) |
| 8 | 遊戲內按登出 | 帳號列回訪客 | ![](screenshots/lobby-sso/08-game-signed-out.png) |
| 9 | 回大廳 | `/api/session` 回 `user: null` | ![](screenshots/lobby-sso/09-lobby-signed-out.png) |
| 10 | 查本機大廳資料庫 | 帳號 id 與步驟 4 相同；登出後該帳號 0 筆 session | ![](screenshots/lobby-sso/10-db-local-account.png) |

## 負向檢查（`/api/lobby/me`）

| 輸入 | 狀態 | 回應 |
|------|------|------|
| 正確票證 | 200 | 帳號與 issuer |
| 沒帶票證 | 401 | `缺少大廳票證` |
| 改 payload 的 sub／name，沿用原簽章 | 401 | `票證簽章無效` |
| 大廳發給 `j7` 的票證 | 401 | `票證不是給這款遊戲的` |

WebSocket 入座走同一個驗證函式；單元測試 `tests/lobby-auth.test.ts` 另涵蓋過期、未來簽發、缺 sub、kid 不符、alg 非 ES256、格式錯誤、超長票證。

## 限制

- 大廳登入頁只允許導回 `https://*.yanchen.app`，本機測試登入後停在大廳首頁，步驟 4 由腳本直接開遊戲網址。依登入頁程式，正式網域（ws.yanchen.app）在允許清單內，會導回遊戲；尚未在正式站實測。
- 伺服器沒有以帳號去重座位：同一帳號在另一個分頁仍會看到入座鈕（步驟 7）。
- 帳號只決定入座名稱；斷線重連仍沿用原本的座位 token，不以帳號找回座位。
- 尚未部署：正式站 ws.yanchen.app 仍是不含大廳帳號的版本。
