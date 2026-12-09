## Purpose

記錄詐賭巫師線上房間、秘密下注與電腦玩家的現況基線。依據為 `origin/main` 的 `68e851d`、現有規格與測試；不代表已完整還原原版牌表或取得素材授權。

## Requirements

### Requirement: 房間席位和開局條件

系統 SHALL 支援二至四名玩家在房間中對局，僅允許房主於所有玩家準備後開始；二人模式為實驗性改編。

#### Scenario: 拒絕第五名玩家入座

- **WHEN** 房間已有四名玩家且第五人嘗試入座
- **THEN** 第五人不得取得玩家席位

#### Scenario: 尚未全部準備

- **WHEN** 房主嘗試開始但仍有玩家尚未準備
- **THEN** 對局不得開始

### Requirement: 秘密下注

系統 SHALL 對其他玩家隱藏尚未揭示的下注號碼，並公開已確認下注的數量。

#### Scenario: 玩家確認下注

- **WHEN** 玩家確認下注而結算尚未揭示
- **THEN** 其他玩家可看到下注數量但不得收到其下注號碼

### Requirement: 斷線恢復席位

系統 SHALL 在玩家斷線時暫停對局，並允許持有該席位憑證的玩家重連原席位。

#### Scenario: 斷線後重新連線

- **WHEN** 已入座玩家斷線後使用原席位憑證重新連線
- **THEN** 系統恢復其原席位與可見狀態並繼續對局

### Requirement: 電腦玩家遵守秘密資訊

系統 SHALL 支援房主增減電腦玩家，且電腦玩家的決策僅依其自身有權看到的資訊。

#### Scenario: 對手秘密資訊改變

- **WHEN** 不改變電腦玩家可見視圖而變更對手隱藏資訊
- **THEN** 電腦玩家的決策不得因此改變

## Evidence and limits

「已驗」表示 2026-12-04 執行通過。斷線細節見 `connection-recovery`，電腦玩家細節見 `computer-players`。

| 需求 | 測試檔 | 測試名稱 | 狀態 |
|---|---|---|---|
| 房間席位和開局條件 | `tests/engine.test.ts` | `seats up to 4 and rejects the fifth player`、`starts with 2, 3 or 4 ready players; only host; not before all ready` | 已驗 |
| 秘密下注 | `tests/room.test.ts` | `never sends other players bet numbers over the wire before the reveal` | 已驗 |
| 秘密下注（完整對局） | `tests/room.test.ts` | `%i 人：完整三場，途中斷線重連、伺服器重啟後以憑證回座，全程不外洩下注與覆蓋牌`：2、3、4 人各打完三場，每則送給玩家的狀態在下注與施法階段都不含下注號碼與他人覆蓋牌內容 | 2026-12-06 已驗 |
| 秘密下注（兩位真人畫面） | `e2e/requirements.e2e.ts` | `尊上原始需求：電腦陪玩、手牌上限 8、下注只公開數量、號碼卡對齊鬥士、多張咒語與玩家施法區` | 已驗；2026-12-09 對正式站，雙方只看到對方「押注 N 個」 |
| 斷線恢復席位 | `tests/room.test.ts` | `pauses on disconnect and resumes when the token reconnects to the same seat` | 已驗 |
| 電腦玩家遵守秘密資訊 | `tests/bot.test.ts` | `decides from its own view only: changing hidden opponent data does not change the choice` | 已驗 |

- 未驗證真人試玩或實體手機。
- `npm ci` 的結果依 npm 版本而異，見 `openspec/baseline-report.md`。
