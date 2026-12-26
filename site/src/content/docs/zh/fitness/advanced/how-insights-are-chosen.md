---
title: 洞察是如何挑选的
description: 什么会让一张卡片出现在“洞察”里，卡片之间怎么排名，以及为什么有些会被省掉。
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

“洞察”是一份简短的清单。Veloq 在你的资料库里找值得一说的事，丢掉过时的和依据薄弱的，给剩下的排名，然后只显示最好的几张。这一切都是应用引擎里的规则，在你自己的数据上运行。不涉及任何模型，也没有任何东西离开手机。

{{diagram insight-is-chosen}}

## 门槛

一张卡片在打分之前要过两关。

**够新。**卡片背后的事件必须是最近发生的。卡片的窗口是 {{fact insights.asked.activeWindowDays}} 天，除非它有自己的窗口：

| 卡片                 | 窗口                                                          |
| -------------------- | ------------------------------------------------------------- |
| 最近的路段纪录       | 最近 {{fact insights.recentPrWindowDays}} 天                  |
| 变了的路段           | 最近 {{fact insights.sectionChangeWindowDays}} 天             |
| 这周对比上周         | 这一周                                                        |
| 你有望打破的纪录     | 体能在最近 {{fact insights.staleCrossingWindowDays}} 天内越过了涨幅 |

“你有望打破的纪录”出现的条件是：你的体能刚刚升到比你创下纪录那天高出 {{fact insights.staleMinGainPercent}} %，而 {{fact insights.staleCrossingWindowDays}} 天前还没有高出这么多。纪录至多是 {{fact insights.staleRecordMaxAgeDays}} 天前的，这个路段至少 {{fact insights.staleThresholdDays}} 天前才最后跑过，而且最新的 eFTP 或临界速度读数在 {{fact insights.staleCrossingWindowDays}} 天以内。体能早就稳定在旧纪录之上的，不会提示。

**够多次。**趋势需要足够多的努力才算趋势。配速匹配时的心率趋势，在一个路段上每次活动取一次努力，把你最近的 {{fact insights.efficiencyRecentBlock}} 次活动与之前最多 {{fact insights.efficiencyBaselineBlock}} 次比较，其中没有哪次超过 {{fact insights.efficiencyOldestDays}} 天。它需要 {{fact insights.efficiencyComparisonActivities}} 次活动才会给出方向，活动数少于两块加起来的数量时，这两块会相应变小。路段页面画的则是你自己选择的范围。“你有望打破的纪录”至少需要 {{fact insights.staleMinTraversals}} 次过去的通过，最近的路段纪录则至少需要在这个路段出行 {{fact insights.recentPrMinOutings}} 次。

## 得分

通过的每张卡片都会打分。各项相加，其中最大的是卡片自己的优先级：

| 项             | 它给多少                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------ |
| 优先级         | 卡片的优先级每低于六一级，就给 {{fact insights.priorityStep}}，所以优先级最高的得分最多     |
| 置信度         | 最多 {{fact insights.confidenceWeight}}，与卡片背后的努力次数成正比                         |
| 卡片种类       | 每个种类有一个基础分，路段纪录和心率趋势较高，这周对比上周较低                              |
| 具体程度       | 卡片点出数字、地点和不是“现在”的日期，就加分，不管用哪种语言阅读                           |
| 与自己比较     | 拿你和你自己的过去比较的卡片给 {{fact insights.temporalSelfBonus}}                          |
| 信号           | 变化在你自己波动范围的半个到两个标准差之间时最多，更大时减少，更小时没有                    |
| 路段相关度     | 最多 {{fact insights.rankingWeight}}，给引擎评价很高的路段的卡片                            |

置信度是努力次数除以那一类卡片“已经足够确定”的次数，上限为一。这个次数因卡片种类而异，所以两次努力的趋势排在同样的十次努力的趋势之后。没有努力可数的卡片，比如重新切分过的路段，完全没有置信度，只按优先级和种类排名。

### 路段相关度

路段的相关度混合了四样东西。新近程度占比最大：它随着路段上次骑行以来的天数而下降，时间常数大约是六个月。进步程度其次，用你最近三次努力的中位数与之前三次比较，没有哪次比最新一次早过 {{fact routes.trendReachDays}} 天，面板会写出比较追溯到哪个月。异常程度是你最近一次努力偏离你平时水平有多远，参与度是你骑这个路段的频率，与你骑得最多的那个路段相比。路段卡片的面板在 **{{label insights.ranking.title}}** 下列出它们：{{label insights.ranking.recency.label}}、{{label insights.ranking.improvement.label}}、{{label insights.ranking.anomaly.label}}和{{label insights.ranking.engagement.label}}。

## 留下什么

清单最多保留 {{fact insights.maxTotal}} 张卡片。同一种类最多保留 {{fact insights.maxPerCategory}} 张，路段纪录可以多留第三张。路段故事总共最多出现 {{fact insights.sectionStories}} 条，如果某个路段已经被最近的纪录或更强的故事覆盖，关于它的故事就被省掉。如果某一种类的名额里有一条下降，而名额之外有一条进步在等着，进步就取代下降的位置。

## 看看被略去的内容

每次同步之后，Veloq 会存下列表展示了哪些卡片、略去了哪些，以及每一张被略去的卡片所依据的规则。被略去的卡片会出现在 **{{label backgroundJobs.log.title}}** 里，旁边写着那条规则。展示过的卡片，在你打开静默条目之后会列出来。备份会带上这些行，退出登录会清除它们。

## 卡片什么时候出现

有些触发条件就是简单的阈值：

- 体能里程碑：你的估算 FTP 相比 30 到 112 天前的读数上升了 {{fact insights.ftpRiseWatts}} 瓦或下降了 {{fact insights.ftpFallWatts}}。卡片的日期是读数越过阈值的那一天，28 天后消失。对跑步和游泳，超过配速死区的任何进步都算，或者下降 {{fact insights.paceFallPercent}} %。
- 路段纪录：在一个路段上创下新的最佳。这一行会说明它是多少次努力中最快的，如果被它超过的最佳成绩是一年多以前创下的，还会写出那个成绩的月份和年份。路线纪录需要三次尝试。
- 这周对比上周：变化达到 {{fact insights.volumeChangePercent}} %。
- 心率趋势：变化要超过它百分之九十五区间的 {{fact insights.efficiencyMargins}} 倍，超过你平均心率的 {{fact insights.efficiencyChangePercent}} %，取整后至少 {{fact insights.efficiencyMinHrChangeBpm}} bpm。只有最近 {{fact insights.efficiencyNewClaimDays}} 天内有活动落在这个路段上，而且 {{fact insights.efficiencyNewClaimDays}} 天前并没有同样的变化，才算新的。心率趋势按证据的强弱排序，不管指向哪个方向。
- 心率变异性：读取最近 {{fact insights.hrvWindowDays}} 天，它总会说点什么，包括“没有明显变化”。
- 力量：一个月里至少有 {{fact insights.strengthMinSets}} 组加权组数。平衡和进步怎么读，见[力量图表](../strength-figures/)。

任何卡片的面板里都有 **{{label insights.howCalculated}}**，会给出这张卡片背后的方法。

{{walk insight-sheet}}
