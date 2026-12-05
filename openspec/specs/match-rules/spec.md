## Purpose

以目前線上版本 `68e851d` 的規則引擎與測試為基線，描述一局的核心流程；牌表為原創試作，並非已核對的原版牌表。

## Requirements

### Requirement: 順序下注與施法

系統 SHALL 依起始座位順時針進行下注，所有玩家下注完成後才進入施法，並拒絕不合法的行動。

#### Scenario: 下注未完成

- **WHEN** 尚有玩家未下注
- **THEN** 施法不得開始

#### Scenario: 非當前玩家施法

- **WHEN** 非當前玩家嘗試施法
- **THEN** 系統拒絕該行動

### Requirement: 下注賞金

系統 SHALL 依玩家本場押注的號碼數計算命中賞金：單押兩倍、雙押一倍、三押一半並向上取整。

#### Scenario: 三押命中奇數賞金

- **WHEN** 玩家押三個不同號碼並命中賞金為奇數的勝者
- **THEN** 系統將賞金除以二後向上取整

### Requirement: PASS 與窺視

玩家 PASS 後 SHALL 不得在本場繼續行動；窺視結果 SHALL 只提供給執行窺視的玩家。

#### Scenario: PASS 後試圖行動

- **WHEN** 玩家已在本場 PASS 後嘗試行動
- **THEN** 系統拒絕該行動

#### Scenario: 窺視鬥士暗牌

- **WHEN** 玩家合法窺視指定鬥士
- **THEN** 僅窺視者可見該鬥士的覆蓋牌資訊

### Requirement: 全員退場不計場

預設情況下，全部鬥士退場的比賽 SHALL 不計入三場，系統繼續同一場次。

#### Scenario: 第三場所有鬥士退場

- **WHEN** 第三場所有鬥士均退場
- **THEN** 本場不計入並繼續進行第三場，而非結束對局

### Requirement: 手牌與最終排名

系統 SHALL 在場間依規則補牌且手牌不得超過八張；三場有效比賽後計算排名。

#### Scenario: 場間補牌

- **WHEN** 玩家場間補牌
- **THEN** 補牌後手牌數不得超過八張

### Requirement: 每場起始狀態

系統 SHALL 在每場開始時翻出五位鬥士與一位裁判，並重置每位玩家的押注與 PASS。第一場起始玩家隨機；之後由金幣最多者起始，同額隨機。

#### Scenario: 進入第二場

- **WHEN** 第一場結算後全員完成補牌
- **THEN** 由金幣最多的玩家起始第二場下注

### Requirement: 施法合法性與裁判禁咒

系統 SHALL 檢查手牌、目標與裁判限制。裁判禁止的咒語只能在第三場支付 2 金幣違規使用，每人一次。

#### Scenario: 第三場付費禁咒

- **WHEN** 玩家在第三場第一次付費施放被禁咒語
- **THEN** 系統扣 2 金幣並接受施放，第二次則拒絕

#### Scenario: 非法目標

- **WHEN** 玩家對不符合該牌規定的目標施法
- **THEN** 系統拒絕，手牌不變

## Evidence and limits

除另註明外，測試在 `tests/engine.test.ts`。「已驗」表示 2026-12-04 執行通過。

| 需求 | 測試名稱 | 狀態 |
|---|---|---|
| 順序下注與施法 | `goes clockwise from the start seat and blocks casting until everyone bet`、`rejects non-current players, unknown cards, illegal targets and banned spells` | 已驗 |
| 下注賞金 | `pays single ×2, double ×1, triple half rounded up` | 已驗 |
| PASS 與窺視 | `PASS ends a player actions for the round`、`peek reveals one fighter face-down cards only to the peeker` | 已驗 |
| 全員退場不計場 | `default rule: all-ejected rounds replay the same round number, including round 3, and play continues normally` | 已驗 |
| 手牌與最終排名、每場起始狀態 | `discards then draws up to 4 without exceeding 8, three rounds then a ranking` | 已驗；第一場隨機與同額隨機只讀過程式碼 |
| 施法合法性與裁判禁咒 | `third round allows one paid banned spell per player, costing 2 gold` | 已驗 |
| 待決規則現況：棄牌不洗回 | `現況：咒語牌庫抽完時補牌抽 0 張，棄牌不洗回牌庫（規則書未定，待尊上決定）` | 2026-12-06 已驗 |
| 待決規則現況：第三場重打重置違規 | `現況：第三場全員淘汰重打時，違規次數重置，可再付 2 金幣違規一次（規則書未定，待尊上決定）` | 2026-12-06 已驗 |
| 咒語效果與牌面一致 | `tests/cards.test.ts`：`每張咒語的效果與牌面、規則書一致`（20 種咒語逐張）、`亡靈只反轉戰力加減，賞金類效果不變（p17）`、`換班令是支援咒語，禁止支援咒語的裁判也禁止它（p18 Dimension Door）` | 2026-12-06 已驗 |

- 牌表 `src/shared/cards.ts` 是原創試作。原版規則書只在第 17–18 頁說明少數卡的規則（亡靈、Ferine、Lester、Alteration、Dimension Door、Dispel Magic、Mana Boost／Seal、Metamorphosis、Reflection／Anti-Magic Field），沒有完整牌表，因此無法逐卡比對原版數值。2026-12-06 核對的是：各類咒語的放置方式（第 10 頁）、亡靈反轉（第 17 頁）、解除只作用於場上咒語、魔力增幅／封印只改魔力、支援咒語受禁令約束（第 18 頁）與牌面文字，全部一致，未發現需修改的效果。素材權利尚未核對。
- 棄牌不會洗回咒語牌庫，牌庫抽完後補牌為 0 張；第三場重打時，違規次數會重置。兩者皆為引擎現況，產品規則未明定，待尊上決定。現況由下表兩支「現況」測試固定，改規則時要一併改測試。
- 對照原版規則書（tesera.ru 的 `CM-Rulebook.pdf`，以下為 PDF 頁碼），兩項都沒有明文依據：
  - 棄牌：第 15 頁「回合結束」只把鬥士洗回鬥士牌堆，用過的咒語放進棄牌堆；第 16 頁只說棄牌堆是公開資訊；第 20 頁流程摘要第 9 步寫「Reshuffle the Fighter & Spell Decks」，與第 15 頁不一致，也沒寫牌庫抽完時怎麼辦。
  - 違規次數：第 16 頁寫第三場可付 2 金幣使用一張被禁咒語；同頁全員退場規則寫「The overall round count doesn't increase.」，但沒寫重打的第三場是否重新給一次違規。
