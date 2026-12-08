## Purpose

描述每場比賽結束後的魔力判定、勝者、賞金明細與最終排名的現況。依據為 `68e851d` 的規則引擎與測試；押注倍率與手牌上限見 `match-rules`。

## Requirements

### Requirement: 魔力上限與裁判處置

全員 PASS 後系統 SHALL 翻開所有覆蓋咒語，並比較每位鬥士的魔力總和與裁判上限。等於上限不處置；超過時依裁判解除該鬥士的咒語或令其退場。

#### Scenario: 魔力等於上限

- **WHEN** 鬥士的魔力總和等於裁判上限
- **THEN** 該鬥士保留咒語並繼續比賽

#### Scenario: 超過解除型裁判的上限

- **WHEN** 鬥士的魔力總和超過解除型裁判的上限
- **THEN** 該鬥士的咒語被棄置，但仍留在場上

### Requirement: 勝者判定

系統 SHALL 以最終戰力最高的在場鬥士為勝者，同分時取基礎戰力較高者。亡靈鬥士 SHALL 反轉咒語的戰力效果。

#### Scenario: 最終戰力同分

- **WHEN** 兩位鬥士的最終戰力同為最高
- **THEN** 基礎戰力較高者獲勝，結算標記為平手決勝

### Requirement: 玩家區加成

玩家區的賞金加成 SHALL 只在該玩家命中時生效。

#### Scenario: 未命中

- **WHEN** 有加成的玩家沒有押中勝者
- **THEN** 該玩家本場賞金為 0

### Requirement: 全員退場的賞金

全部鬥士退場時 SHALL 沒有勝者，且所有玩家的賞金為 0。

#### Scenario: 五位鬥士都退場

- **WHEN** 五位鬥士都因超過上限而退場
- **THEN** 結算顯示無勝者，每位玩家的金幣不變

### Requirement: 結算明細

每場結束時系統 SHALL 顯示裁判與魔力上限、各鬥士的戰力計算、勝者、每位玩家的押注與賞金；內容以引擎的結算結果為準。

#### Scenario: 一場結束

- **WHEN** 一場比賽結算完成
- **THEN** 結算畫面自動開啟，關閉後可以重新開啟

### Requirement: 最終排名

系統 SHALL 依金幣排名，同額比較剩餘手牌數，仍相同則並列。

#### Scenario: 金幣與手牌數都相同

- **WHEN** 兩位玩家的金幣與剩餘手牌數都相同
- **THEN** 兩人名次相同

### Requirement: 最終結算框先顯示排名

整局結束時結算框 SHALL 以「最終排名」為標題，先列名次、金幣與手牌數，並標出自己那一列；最後一場的結算明細放在排名下方。結算框 SHALL 提供「同桌再來一局」（只有房主看得到）、「回首頁開新房」與「回遊戲大廳」，三者點擊區至少 44px。

#### Scenario: 整局結束

- **WHEN** 第 3 場結算完成
- **THEN** 結算框標題是「最終排名」，排名列在「第 3 場結算明細」之前

### Requirement: 同桌再來一局

整局結束後房主 SHALL 能把同一桌帶回準備室：座位與電腦保留，金幣、手牌、咒語區與押注重置，真人需要重新按準備。非房主或尚未終局時引擎 SHALL 拒絕。依據：`src/shared/engine.ts:262` `rematch`、`src/shared/protocol.ts:86`。

#### Scenario: 房主按下同桌再來一局

- **WHEN** 整局結束後房主按「同桌再來一局」
- **THEN** 全桌回到準備室，電腦已準備，真人待準備，金幣回到起始值

## Evidence and limits

「已驗」表示 2026-12-04 執行通過。

| 需求 | 測試檔 | 測試名稱 | 狀態 |
|---|---|---|---|
| 魔力上限與裁判處置 | `tests/engine.test.ts` | `mana equal to the limit does not trigger; exceeding ejects`、`dispel judge discards the fighter spells and keeps it in the fight` | 已驗 |
| 勝者判定 | `tests/engine.test.ts` | `equal final power is won by the higher base power; undead reverses spells`、`flags a tie only when the top final power is shared` | 已驗 |
| 玩家區加成 | `tests/engine.test.ts` | `player-targeted enduring spells sit in that player zone and modify only a hit` | 已驗 |
| 全員退場的賞金 | `tests/engine.test.ts` | `all ejected: no tie, every spell counts 0, gold unchanged` | 已驗 |
| 全員退場的賞金（畫面） | `e2e/all-ejected.e2e.ts` | `全員鬥士退場：結算框顯示無勝者、每位鬥士退場、全員 0 賞金，本場不計並重打` | 已驗畫面；狀態由引擎產生、連線為模擬，不經伺服器 |
| 結算明細 | `e2e/settlement.e2e.ts` | `每場結算：裁判、鬥士戰力計算、勝者、每位下注與賞金都與引擎結果一致，長名稱在桌面與手機不溢出` | 已驗 |
| 最終排名 | `tests/engine.test.ts` | `ranks by gold, then remaining hand size, otherwise a shared rank` | 已驗 |
| 最終結算框先顯示排名 | `e2e/walk.e2e.ts`、`e2e/ai.e2e.ts` | `走訪 desktop 1440…`、`走訪 mobile 390…` | 2026-12-08 已驗 |
| 同桌再來一局 | `tests/rematch.test.ts`、`e2e/walk.e2e.ts` | `房主在終局後把同一桌帶回準備室：座位與電腦保留，金幣與牌重置，真人要重新準備`、`非房主或尚未終局時拒絕` | 2026-12-08 已驗 |

- 平手決勝只有單元測試，沒有在真實對局的畫面上驗過。
