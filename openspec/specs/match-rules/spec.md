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

### Requirement: 裁判牌庫用完時洗牌再抽（尊上決定的補充規則）

規則書沒寫裁判牌庫用完怎麼辦（p15 用過的裁判本局不再使用、p20 第 9 步不重洗裁判）。尊上決定：要翻新裁判而裁判牌庫已空時，系統 SHALL 把用過的裁判洗牌後當成新牌庫再抽，剛下場（或被換班令換掉）的裁判不放進這次洗牌、留在用過區；用過區只有這一位時才把它洗回。場與場之間與場中換班令走同一套規則。每次洗牌記一筆洗牌事件與一則紀錄。

#### Scenario: 多次全員退場後裁判用完

- **WHEN** 第 N 場結束時裁判牌庫已空
- **THEN** 其餘用過的裁判洗牌成新牌庫，下一場的裁判與剛下場的不同
- **AND** 牌庫、用過區與場上裁判合起來剛好是整副，沒有重複

#### Scenario: 正常三場

- **WHEN** 裁判牌庫張數足夠打完三場
- **THEN** 不洗裁判，每場結束只洗鬥士

### Requirement: 施法合法性與裁判禁咒

系統 SHALL 檢查手牌、目標與裁判限制。裁判禁止的咒語只能在第三場支付 2 金幣違規使用，每人一次。

#### Scenario: 第三場付費禁咒

- **WHEN** 玩家在第三場第一次付費施放被禁咒語
- **THEN** 系統扣 2 金幣並接受施放，第二次則拒絕

#### Scenario: 非法目標

- **WHEN** 玩家對不符合該牌規定的目標施法
- **THEN** 系統拒絕，手牌不變

### Requirement: 人數與二人改編

系統 SHALL 只接受 2–4 位玩家入座開局。2–4 人皆每人起始 8 張咒語、2 金幣，場間補牌抽 4 張、手牌上限 8 張（原版規則書第 7、14 頁的 3–4 人規則）。2 人局是本站改編，原版規則書沒有，房間大廳與每場結算 SHALL 標示「二人實驗模式」。原版 5–6 人規則（起始 6／5 張、補 3 張、上限 6）不實作。

#### Scenario: 第五人入座

- **WHEN** 四個座位都有人時又有人要入座
- **THEN** 系統拒絕，提示房間已滿

#### Scenario: 二人局標示

- **WHEN** 房間只有兩位玩家
- **THEN** 大廳說明原版為 3–6 人、2 人局沿用 3–4 人的手牌規則且平衡未經試玩，每場結算顯示「二人實驗模式」；三人以上不顯示

### Requirement: 持續咒語隨附著對象離場

持續咒語附著的鬥士或裁判離場時，系統 SHALL 把該持續咒語一併放進棄牌堆（原版規則書第 16 頁 Discarding Enduring Spells）。

#### Scenario: 換掉裁判

- **WHEN** 裁判身上有持續咒語，且有人施放換裁判的咒語
- **THEN** 舊裁判身上的持續咒語進棄牌堆，新裁判的魔力上限回到牌面值

#### Scenario: 解除裁定

- **WHEN** 裁判對超出上限的鬥士裁定解除
- **THEN** 該鬥士身上的所有咒語（含持續咒語）進棄牌堆，持續咒語的賞金加成不再計入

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
| 人數與二人改編 | `tests/rulebook.test.ts`：`只支援 2–4 人：第 5 人入座被拒，1 人不能開局（規則書 3–6 人，5–6 人的 6 張／5 張起手未實作）`、`%i 人：每人起始 8 張、2 金幣，牌庫扣掉發出的張數`、`%i 人：場間補牌抽 4 張、手牌上限 8`（2、3、4 人各一）、`座位不連號時，下注與施法仍依座位順時針跳過空位`、`2 人局在開局紀錄標示二人實驗模式，3 人局不標示`；E2E `e2e/game.e2e.ts`：`手機寬度：長暱稱、二人局牌桌不破版`（大廳說明）、`e2e/ai.e2e.ts`：`一位真人＋一台電腦：二人局打完三回合`（結算標示）、`兩位真人＋一台電腦：混合局，真人斷線時電腦暫停，重連後打完三回合`（三人不標示） | 2026-12-06 已驗 |
| 持續咒語隨附著對象離場 | `tests/rulebook.test.ts`：`p16 Discarding Enduring Spells：換掉裁判時，裁判身上的持續咒語一起棄置`、`p13 解除：鬥士身上的持續咒語一起棄置，賞金回到牌面` | 2026-12-06 已驗 |
| 裁判牌庫用完時洗牌再抽 | `tests/rulebook.test.ts`：`尊上決定：場與場之間裁判牌庫用完時，用過的裁判洗牌後再抽，剛下場的裁判留在用過區`、`尊上決定：固定種子重打十場全員退場，每輪牌庫內不重複、剛下場的裁判不連莊，最後三場照常打完`（種子 1、7、42、2026）、`八位裁判的正常三場不會用完牌庫，也不洗裁判；第 1、2 場結束只洗鬥士`、`場中用換班令換裁判、裁判牌庫已空時，用過的裁判（不含被換掉的這位）洗牌後再翻（與場間同一套規則）` | 2026-12-07 已驗 |
| 咒語效果與牌面一致 | `tests/cards.test.ts`：`每張咒語的效果與牌面、規則書一致`（20 種咒語逐張）、`亡靈只反轉戰力加減，賞金類效果不變（p17）`、`換班令是支援咒語，禁止支援咒語的裁判也禁止它（p18 Dimension Door）` | 2026-12-06 已驗 |

- 牌表 `src/shared/cards.ts` 是原創試作。原版規則書只在第 17–18 頁說明少數卡的規則（亡靈、Ferine、Lester、Alteration、Dimension Door、Dispel Magic、Mana Boost／Seal、Metamorphosis、Reflection／Anti-Magic Field），沒有完整牌表，因此無法逐卡比對原版數值。2026-12-06 核對的是：各類咒語的放置方式（第 10 頁）、亡靈反轉（第 17 頁）、解除只作用於場上咒語、魔力增幅／封印只改魔力、支援咒語受禁令約束（第 18 頁）與牌面文字，全部一致，未發現需修改的效果。素材權利尚未核對。
- 棄牌不會洗回咒語牌庫，牌庫抽完後補牌為 0 張；第三場重打時，違規次數會重置。兩者皆為引擎現況，產品規則未明定，待尊上決定。現況由下表兩支「現況」測試固定，改規則時要一併改測試。
- 對照原版規則書（tesera.ru 的 `CM-Rulebook.pdf`，以下為 PDF 頁碼），兩項都沒有明文依據：
  - 棄牌：第 15 頁「回合結束」只把鬥士洗回鬥士牌堆，用過的咒語放進棄牌堆；第 16 頁只說棄牌堆是公開資訊；第 20 頁流程摘要第 9 步寫「Reshuffle the Fighter & Spell Decks」，與第 15 頁不一致，也沒寫牌庫抽完時怎麼辦。
  - 違規次數：第 16 頁寫第三場可付 2 金幣使用一張被禁咒語；同頁全員退場規則寫「The overall round count doesn't increase.」，但沒寫重打的第三場是否重新給一次違規。

### 逐卡例外對照（原版規則書第 12–18 頁）

| 規則書 | 原版內容 | 本站對應 | 證據 |
|---|---|---|---|
| p12 Detect Magic | 棄一張手牌偷看一位鬥士的覆蓋牌，算一次行動；沒手牌只能 PASS | 「窺視」：棄一張手牌，輪到下一位，不算 PASS | `tests/rulebook.test.ts`：`p12 Detect Magic：窺視算一次行動，輪到下一位且不算 PASS；沒有手牌只能 PASS`；`tests/engine.test.ts`：`peek reveals one fighter face-down cards only to the peeker` |
| p16 違規打出 | 違反裁判禁令打出的牌被棄置 | 直接拒絕，手牌不變（第三場付費違規除外） | `tests/engine.test.ts`：`rejects non-current players, unknown cards, illegal targets and banned spells` |
| p16 全員退場 | 回合數不增加 | 同場重打 | 見上表「全員退場不計場」 |
| p16 Discarding Enduring Spells | 附著對象被棄置時，持續咒語一併棄置 | 換裁判、解除時一併棄置 | 見上表「持續咒語隨附著對象離場」 |
| p16 違規使用 | 第三場付 2 金幣使用一張被禁咒語 | 同，每人一次（第三場重打見待確認），金幣不足 2 時拒絕 | 見上表「施法合法性與裁判禁咒」 |
| p17 亡靈 | 戰力加減反轉 | lich、wisp 反轉戰力加減，賞金效果不變 | `tests/cards.test.ts`：`亡靈只反轉戰力加減，賞金類效果不變（p17）` |
| p17 Ferine、Lester | 裁判特殊能力（上限與裁定隨機；解除魔力 ≤4 鬥士身上的咒語） | 無對應：本站 8 位裁判只有上限、裁定與禁令 | N/A |
| p18 Alteration、Metamorphosis、Reflection／Anti-Magic Field | 各卡特殊規則 | 無對應牌 | N/A |
| p18 Dimension Door | 換裁判，屬支援咒語 | 「換班令」（gate），受禁止支援咒語的裁判限制 | `tests/cards.test.ts`：`換班令是支援咒語，禁止支援咒語的裁判也禁止它（p18 Dimension Door）` |
| p18 Dispel Magic | 只能指定場上的牌，不能取消剛施放的支援咒語 | 「拆解術」（unweave）只能指定場上正面咒語；一次性支援咒語施放後不在場上 | `tests/rulebook.test.ts`：`p18 Dispel Magic：不能取消剛施放的一次性支援咒語（它已不在場上）` |
| p18 Mana Boost／Seal | 只改魔力 | 「魔力湧泉」「魔力帷幕」只改魔力 | `tests/cards.test.ts`：`每張咒語的效果與牌面、規則書一致` |

### 待確認（規則書沒寫或與本站不同，待尊上決定）

- 2 人局：原版沒有 2 人規則，目前沿用 3–4 人參數，平衡未經真人試玩。
- 5–6 人：原版支援，本站上限 4 人，未實作 6／5 張起手、補 3 張、上限 6。
- 違規要有 2 金幣：p16 沒寫金幣不足時能否違規；本站要求至少 2 金幣。
- 棄牌不洗回、第三場重打重置違規：見上文。
- 只核對英文版 PDF，日文原版未核對。
