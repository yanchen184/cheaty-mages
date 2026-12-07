## Purpose

補充 `room-and-privacy` 的斷線恢復席位需求，描述暫停、重送、重連與狀態保存的現況。依據為 `68e851d`。

## Requirements

### Requirement: 斷線期間暫停

任一已入座玩家離線時，系統 SHALL 拒絕所有對局行動，直到該玩家重連。

#### Scenario: 有人離線時行動

- **WHEN** 一位玩家離線而另一位玩家嘗試行動
- **THEN** 系統拒絕該行動

### Requirement: 各階段重連

玩家在下注、施法或補牌階段重連後 SHALL 回到原座位，手牌不變；尚未確認的選擇不保留。

#### Scenario: 選號後未確認即斷線

- **WHEN** 玩家選了號碼但未確認就斷線，之後重新連線
- **THEN** 玩家回到原座位，仍輪到自己下注

### Requirement: 重送只生效一次

系統 SHALL 以請求識別碼辨認重送的行動，同一行動只生效一次。

#### Scenario: 重送同一行動

- **WHEN** 客戶端以相同識別碼再次送出行動
- **THEN** 系統回覆原本的結果，不再次執行

### Requirement: 連線後沒有收到狀態

客戶端連線後若逾時未收到第一個狀態，SHALL 自動重新連線。

#### Scenario: 伺服器沒有送出狀態

- **WHEN** 連線已建立但逾時未收到狀態
- **THEN** 客戶端重新連線並進入房間

### Requirement: 席位憑證

同一憑證的新連線 SHALL 取代舊連線；無法辨認的憑證 SHALL 只能旁觀。

#### Scenario: 同一玩家開第二個分頁

- **WHEN** 玩家以同一憑證開啟第二個分頁
- **THEN** 第一個分頁的連線關閉，席位不變

### Requirement: 保存房間狀態

系統 SHALL 在每次狀態改變後保存房間狀態與席位憑證。

#### Scenario: 玩家入座

- **WHEN** 玩家成功入座
- **THEN** 已保存的資料包含該席位與憑證

### Requirement: 伺服器重啟後恢復對局

伺服器重啟後，系統 SHALL 從保存的狀態恢復對局，並把重啟時斷掉連線的真人座位視為離線，直到該玩家以席位憑證重連；在此之前對局暫停，電腦玩家不行動。休眠喚醒時連線仍在的座位維持在線。

#### Scenario: 重啟後只有一位真人回座

- **WHEN** 伺服器在對局中重啟，之後只有一位真人以憑證重連
- **THEN** 其他真人顯示離線、對局暫停、行動被拒絕、電腦玩家不行動；全員回座後手牌與輪到的座位與重啟前相同，對局可打完

#### Scenario: 休眠喚醒

- **WHEN** 房間從休眠喚醒且玩家的連線仍在
- **THEN** 這些玩家維持在線，電腦玩家照常接續

## Evidence and limits

「已驗」表示 2026-12-04 執行通過。

| 需求 | 測試檔 | 測試名稱 | 狀態 |
|---|---|---|---|
| 斷線期間暫停 | `tests/engine.test.ts` | `rejects in-game actions while any seated player is offline` | 已驗 |
| 各階段重連（下注、補牌） | `e2e/phases.e2e.ts` | `二人局：下注與結算斷線重連、鍵盤與觸控施法、玩家咒語區` | 已驗 |
| 各階段重連（施法） | `e2e/game.e2e.ts` | `四人連線：入座、滿房、保密下注、拖牌提示、斷線重連、跑完整局` | 已驗 |
| 重送只生效一次 | `tests/room.test.ts` | `dedupes a resent action by reqId` | 已驗 |
| 連線後沒有收到狀態 | `e2e/game.e2e.ts` | `連線建立後伺服器沒送狀態：逾時後自動重連並進入大廳` | 已驗 |
| 席位憑證 | `tests/room.test.ts` | `a second tab with the same token replaces the first connection`、`an unknown token joins as spectator and cannot act` | 已驗 |
| 伺服器重啟後恢復對局（2、3、4 人） | `tests/room.test.ts` | `%i 人：完整三場，途中斷線重連、伺服器重啟後以憑證回座，全程不外洩下注與覆蓋牌` | 2026-12-06 已驗 |
| 伺服器重啟後電腦玩家等待 | `tests/room.test.ts` | `伺服器重啟後電腦玩家等真人回座才接續，之後跑完整局` | 2026-12-06 已驗 |
| 休眠喚醒 | `tests/room.test.ts` | `休眠喚醒（連線仍在）時不把在線玩家標成離線，電腦玩家照常接續` | 2026-12-06 已驗 |
| 伺服器重啟後恢復對局（真實行程） | 一次性腳本，未進 repo | 本機 `wrangler dev --local --persist-to <暫存目錄>`，兩位真人加一台電腦打到第二場施法後強制結束行程再啟動，見 `openspec/baseline-report.md` | 2026-12-06 已驗 |
| 保存房間狀態 | `tests/room.test.ts` | `persists every state change` | 已驗；Durable Object 寫入另以資料庫截圖佐證，見 `openspec/baseline-report.md` |

- 單元測試以 JSON 序列化的保存資料重建房間模擬重啟，未經過 Durable Object 儲存；真實行程重啟只在本機 wrangler 跑過一次，未在 Cloudflare 線上環境驗證。
- 無連線 24 小時後清除房間：只讀過程式碼，未實測。
- 產品規格第 5 節要求確認動作含狀態版本。訊息有帶 `ver`，但伺服器不檢查它；目前由請求識別碼、階段與輪次檢查防止重複。
