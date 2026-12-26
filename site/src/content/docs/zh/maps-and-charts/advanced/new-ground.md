---
title: 新路线
description: 活动上的新路线数字统计的是什么，为什么按图块而不是按距离，以及它什么时候会变。
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

一次活动可以告诉你它有多少路线是新的：你走过的地方里，之前没有任何活动去过的那部分所占的比例。

{{diagram new-ground-measured}}

## 按图块，不是按道路

它不是按新路的米数来量的。地图被切成缩放级别 {{fact maps.newGroundZoom}} 上固定的图块网格，一次活动的范围就是它的轨迹碰到的那些图块，包括线只是穿过的图块。新路线就是这些图块里，之前没有任何活动碰到过的那部分所占的比例。

应用在这个数字旁边也这么说明：“{{label activity.explanations.newGround}}”

因为网格是固定的，图块边界落在哪里，决定了附近的两条路是否共用一个图块。两条平行的街可能落在同一个图块里，所以第二条不算新的。一条街也可能跨在边界上，碰到两个图块。这个数字衡量的是相对于网格的覆盖程度，它说的就是这个意思。

## 顺序很重要

活动按开始的先后顺序来处理。第一次活动完全是新的，之后的每一次都和它之前的所有活动比较。所以一次活动的数字取决于你之前的整个资料库，而不只取决于这次活动本身，资料库一有变化，所有数字都会整体重新计算。

删除一次活动会清空这些数字并重新开始，因为只有那次活动走过的地方，对之后的活动来说就成了新的。

## 卡片显示什么

活动的统计里，**{{label activity.stats.newGround}}** 以百分比显示，向下取整，下面是 **{{label activity.stats.newGroundTiles}}** 和 **{{label activity.stats.newGroundNewTiles}}**。

{{walk activity-new-ground}}

没有保存轨迹的活动没有这个数字。轨迹读不出来、或者没有有效点的活动同样没有，而且不会计入之后的活动用来比较的范围。
