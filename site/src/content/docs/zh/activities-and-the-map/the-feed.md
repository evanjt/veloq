---
title: 动态
description: 第一个标签页上的活动列表、顶部的卡片，以及每张卡片上有什么。
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

**{{label navigation.feed}}** 标签页是 Veloq 打开时的第一页。最新的在最前，一直往回到你同步过的最早的活动。

{{walk tab-feed}}

## 列表

滚动时更早的活动会陆续加载进来。下拉，Veloq 就会同步。向下滚动时，录制按钮会让开，向上滚动时又回来。

## 摘要卡片

最上面是一张卡片，有一个主要数字，以及一条可以用手指沿着滑动的曲线。右上角的小按钮显示时间段：1W、1M、3M、6M 或 1Y。点一下切到下一个，1Y 之后回到 1W。它打开时是 1M。卡片曲线下方最多有四个较小的数字。点一个，它的图表就会打开。显示哪些数字由你在“设置”里的 **{{label settings.summaryCard}}** 中选择。 <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

如果你的来源里都没有心率变异性、静息心率或体重，这些数字就会省略，而不是显示成空的。

没有体能来源的资料库没有可画的曲线，所以卡片首先显示本周的时间（以小时和分钟计），旁边是本周的活动数量和你的体重，没有曲线。一周内没有活动就显示 0 min。如果没有体能数据，资料库里也什么都没有，这张卡片就会隐藏。你在 **{{label settings.summaryCard}}** 里自己选了主要数字，这个选择就一直有效。

## 一张卡片

每次活动是一张卡片：

- 一张轨迹图，没有 GPS 时则不显示，改为一张较小的卡片；
- 运动类型、名称和日期，以及活动不是来自 intervals.icu 时来源的名称；
- 距离、移动时间和爬升。为零的数字会省略；
- 一条显示你在各区间用时的条形图，最多七段，运动有功率时按功率，否则按心率；
- 跑步、步行、徒步或游泳先显示平均配速，然后是负荷、平均心率和平均功率。

卡片上可能有两个小标签。一个说明你在某条路线上创下了纪录，或距离你的最佳成绩差多少。另一个说明上面的某个路段是纪录或有进步。点任意一个，就会打开活动的对应部分。

力量训练会得到一张显示锻炼肌群的卡片，代替地图。下载失败时，卡片上会写明，并提供重试。

## 长按卡片

长按卡片会打开一个菜单：查看详情、分享、编辑卡片统计、为这一次活动选择地图样式、开关 3D 地形，以及全部重置为默认。只有 intervals.icu 给活动命名过时才有分享，分享的是该页面的链接。

## 第一次启动

资料库里什么都没有时，动态会说明它在等什么：第一次下载、登录、暂停的同步，或者还没有任何内容。每种情况都有一个按钮指向下一步。

## 动态里没有什么

动态里没有日历。今天计划的训练在“洞察”的第一页，全年日历在“体能”里。也没有总计行，只有筛选时的数量。参见[查找活动](../finding-an-activity/)。
