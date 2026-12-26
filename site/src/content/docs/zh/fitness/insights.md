---
title: 洞察标签页
description: “洞察”里的卡片是什么，为什么是这几张而不是别的，以及某一张让你意外时怎么办。
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** 是一份简短的清单，列出这周值得你知道的关于训练的事。它不是信息流。卡片很少，每张都会说它看到了什么，并展示它的依据。

{{walk tab-insights}}

这里的一切都是用固定规则在你自己的手机上算出来的。没有模型在猜你，也没有服务器在盯着你。规则要么触发，要么不触发。

## 顶部

列表顶部显示你今天计划的训练，今天没有的话显示明天的，还有你为这一天写的计划行。训练下面还会统计你这周创下的路段纪录。你的状态和它所在的区间在体能页面和动态里。角落里有个小小的 **{{label insights.beta}}** 徽章，仍然留在这个标签页上，因为这些卡片还在调校。

## 卡片

根据你做过的事，你会看到其中一些：

- **路段纪录：**在你至少骑过或跑过三次的路段上创下的新最佳成绩。这一行会说明它是多少次努力中最快的，如果被它超过的那个最佳成绩是一年多以前创下的，还会写出那个成绩的月份和年份。路线纪录也需要三次尝试。
- **配速匹配时的心率：**在你常去的路段上，同样强度下你的心率有没有变化，用你在那里最近几次活动与之前的活动做对比。卡片会说明比较了哪些活动。它需要有足够多的活动才会判断方向，变化很小时什么都不说。
- **自你的纪录以来体能上升了：**你一段时间前创下一项纪录，而那天你的体能比今天低。
- **体能里程碑：**你的估算 FTP 或临界速度，相比 30 到 112 天前的读数，变化大到值得一提。卡片的日期是读数越过阈值的那一天，28 天后消失。
- **HRV：**这周与上周相比的情况。一旦这周有足够多的读数，这张卡片总会给出一个答案，“没有明显变化”也是个合理的答案。
- **这周对比上周：**差异大到值得注意时出现。
- **路段趋势或路线卡片：**你在一段经常回来的路上越来越快或越来越慢。
- **路段变了：**检测器在过去两周里重新切分、拆分、合并、解散或替换了你的某个路段，或者某条路线被并入别处或被解散。卡片会说明变了什么，知道原因的话也会说明原因，并打开历史记录里的那一条。很小的重新切分和首次检测不会出现。
- **力量平衡和力量进步：**见[力量与肌肉图](../strength-and-the-muscle-map/)。

## 为什么是这几张

触发的卡片并不都会显示。每张卡片都按这些方面打分：多新，背后有多少次努力，是否指出了数字、地点和日期，以及是不是在拿你和你自己比较。得分最高的几张胜出，而且不会有哪一种卡片占满整个列表。没什么可说的日子，卡片就少。这是故意的。

点一张卡片，可以看到数字、它的历史和支撑它的数据。**{{label insights.howCalculated}}** 会显示方法，路段卡片还会显示它的排序条件，比如 **{{label insights.ranking.recency.label}}** 和 **{{label insights.ranking.improvement.label}}**。头部的 **{{label insights.aboutTitle}}** 会解释你所在的这个标签页。

## 四个子标签页

**{{label insights.title}}** 与 **{{label insights.strength}}**（一旦你的资料库有力量训练）、**{{label trainingScreen.routes}}** 和 **{{label trainingScreen.sections}}**（路线匹配开启时）共用这个标签页。

评分方式见[洞察是如何挑选的](../advanced/how-insights-are-chosen/)。
