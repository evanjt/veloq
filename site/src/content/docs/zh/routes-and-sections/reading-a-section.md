---
title: 读懂一个路段
description: 路段页面上的用时是什么意思，以及为什么有些被标成估计值。
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

路段的页面，是你每一次经过它的用时列表，按顺序排好。

## 用时是怎么算出来的

Veloq 会在路段的起点横跨道路画一条线，在终点再画一条。你的用时就是你在两条线之间花的时间。你的设备恰好在哪里记录了一个点并不重要，因为穿越的时刻是根据线两侧的两个点推算出来的。 <!-- figure: a count of the fixes either side of a crossing, not a constant -->

如果你晚了几米才开始录制，或者早了几米就停了，Veloq 会按你在那一端的速度补上缺失的那段路。当它补了 {{fact sections.estimatedFromMetres}} 米或更多时，这个用时在圈列表里会被标为 **{{label sections.estimated}}**。比这少的话，在穿越的误差范围之内，所以用时保持原样。

{{gallery section-lap-list estimated-lap}}

从没有靠近计时线的活动没有用时。它仍然算作一次经过，但不参与排名。

## 它从哪里开始、到哪里结束

当你的许多活动在路段的某一端开始或结束时，页面会说明：这一段上有多少活动在那里开始或结束，有多少继续往前，往外延伸的路段只隔一次点按。路段只有在足够多的行驶继续往前时，才会终止在这样的地方，所以更多的行驶继续往前之后，可能会有一条更长的线。规则见[路段是怎么找到的](../advanced/how-sections-are-found/)。没有记录原因的一端不显示这一行，你命名、固定或手绘的路段也一样，直到之后的一次检测保留了原因。

## 最佳成绩

页面按每个方向列出最快的 {{fact sections.bestEfforts}} 次成绩。反方向骑一个路段是另一个单独的列表，因为上坡和下坡不是同一个坡。

{{walk section-best-efforts}}

## 趋势

趋势说明最近的几次成绩与之前相比如何。有六次或更多成绩时，它拿最近三次的中位数与之前三次的中位数比较。有三到五次时，它拿最近一次与第一次比较。少于三次时它什么也不说，因为两个点不构成趋势。 <!-- figure: the sentence counts efforts, not a constant -->

页面读取你所选范围内的成绩，句子里会写出被比较的最早那次成绩所在的月份，比如“回到 2025 年 12 月”。洞察里该路段的卡片也这样往回数，但止于最近一次成绩之前的 {{fact routes.trendReachDays}} 天，所以多年前骑了很多次、这个月只骑一次的路段，不会因为那几年的成绩就被说成更快了。

## 细小的重画

检测器有时会重画路段的线，而地面几乎没有变动。历史不会把这些逐条列出。它把连续的一批折叠成一条淡色的行，写出这一批所跨的日期，数出重画的次数，并说明地面没有变。它只会讲述那些改动了地面或某一端的重画。

## 置信度

每个路段都有一个置信度分数，依据有多少其他活动落在它的线上，以及落得有多近。线上的活动越多、离线越近，分数越高。
