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
| 保存房間狀態 | `tests/room.test.ts` | `persists every state change` | 已驗；Durable Object 寫入另以資料庫截圖佐證，見 `openspec/baseline-report.md` |

- 伺服器重啟後從保存狀態恢復對局：只讀過程式碼，未實測。
- 無連線 24 小時後清除房間：只讀過程式碼，未實測。
- 產品規格第 5 節要求確認動作含狀態版本。訊息有帶 `ver`，但伺服器不檢查它；目前由請求識別碼、階段與輪次檢查防止重複。
