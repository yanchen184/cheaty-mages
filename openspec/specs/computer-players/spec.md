## Purpose

補充 `room-and-privacy` 的電腦玩家需求，描述席位、行動與暫停的現況。依據為 `68e851d`；不宣稱策略強度。

## Requirements

### Requirement: 電腦玩家席位

只有房主 SHALL 能在等候室新增或移除電腦玩家。開局 SHALL 至少有一位真人；最後一位真人離座時清除所有電腦玩家。

#### Scenario: 最後一位真人離座

- **WHEN** 等候室的最後一位真人離座
- **THEN** 所有電腦玩家一併移除

### Requirement: 電腦玩家完成對局

電腦玩家 SHALL 使用與真人相同的規則引擎，並能與真人打完三場。

#### Scenario: 一位真人加三台電腦

- **WHEN** 一位真人與三台電腦開始對局
- **THEN** 對局可進行到最終排名

### Requirement: 電腦玩家隨真人斷線暫停

任一真人斷線時電腦玩家 SHALL 停止行動，重連後繼續。

#### Scenario: 真人斷線後重連

- **WHEN** 真人斷線後重新連線
- **THEN** 電腦玩家在斷線期間不行動，重連後繼續

### Requirement: 電腦玩家的動作提示

系統 SHALL 顯示電腦玩家的思考與拿牌提示，且提示不含牌面資料。

#### Scenario: 電腦玩家施法

- **WHEN** 電腦玩家拿牌並施法
- **THEN** 其他玩家看到拿牌提示，但收到的訊息不含電腦的隱藏資訊

## Evidence and limits

「已驗」表示 2026-12-04 執行通過。

| 需求 | 測試檔 | 測試名稱 | 狀態 |
|---|---|---|---|
| 電腦玩家席位 | `tests/bot.test.ts` | `adds bots with distinct names, ready and connected, host only`、`needs at least one human and every human ready to start`、`clears bots when the last human leaves` | 已驗 |
| 電腦玩家完成對局 | `tests/bot.test.ts` | `every bot action is accepted by the engine across 200 seeded 2–4 player games` | 已驗 |
| 電腦玩家完成對局（畫面） | `e2e/ai.e2e.ts` | `一位真人＋三台電腦：四人局打完三回合，看得到思考中與拿牌提示，且不洩漏電腦的隱藏資訊` | 已驗 |
| 電腦玩家隨真人斷線暫停 | `tests/room.test.ts` | `bots wait while a human is disconnected and resume after reconnect` | 已驗 |
| 電腦玩家隨真人斷線暫停（伺服器重啟） | `tests/room.test.ts` | `伺服器重啟後電腦玩家等真人回座才接續，之後跑完整局` | 2026-12-06 已驗 |
| 電腦玩家的動作提示 | `tests/room.test.ts` | `bot moves show lift and drop hints without card data, and never leak hidden bot info` | 已驗 |

- 行動被引擎拒絕時的保底（PASS、不棄牌補牌、押 1 號）：只讀過程式碼，200 局測試中沒有觸發條件。
- 策略強度與真人試玩未驗證。
