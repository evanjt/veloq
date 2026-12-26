---
title: 路段是怎么找出来的
description: 检测器对“什么是路段”的规则，一步一步讲清楚。
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

一条规则定义了路段：**一段最长的走廊，其中的通行构成近乎不变。** 这一页剩下的部分，就是把这句话拆开来讲。

{{diagram stretch-becomes-section}}

## 1. 证据

每条轨迹都铺在一张格子网上，每个格子约 {{fact sections.cellMetres}} 米宽。对每个格子，检测器记录有哪些轨迹经过它，以及每条是经过一次、两次，还是三次或更多。这个计数考虑了海拔，所以之字形上坡的各段不会把它虚高。

## 2. 通行划分

相邻的格子，如果经过它们的是同样的轨迹（因为 GPS 抖动，允许差一条），而且这些轨迹经过的次数相同，就会被连在一起。并排的两个格子在一条宽路上会连起来。岔路会把这一段分开。道路使用频率的变化也会：棒棒糖形路线的柄被走两次，环只走一次，柄和环是不同的两段。

分叉灵敏度，是一个分支要承载多大比例的通行，才算作岔路。默认是 {{fact sections.divergencePercent}}%。

## 3. 只有看得见的边界才保留

两段之间的切分，只有在那个分支本身是一个路段时才保留。一个在地图上没人看得出来的切分，会毫无理由地结束一个路段，你也指不出原因。掉头处、环线入口，以及很多活动开始或结束的地方是例外，因为它们每一个都是看得见的结束理由。路段页面会写出它为每一端保留的理由，见[读懂一个路段](../../reading-a-section/)。

路段天生互不重叠。事后不会再去除重叠。

## 4. 支持度

当足够多的活动覆盖一段时，这一段才成为路段，所需的数量取决于它的长度：

| 长度 | 所需经过次数 |
|---|---|
| 不到 {{fact sections.visitTiers.edge1}} 米 | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} 到 {{fact sections.visitTiers.edge2}} 米 | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} 到 {{fact sections.visitTiers.edge3}} 米 | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} 米及以上 | {{fact sections.visitTiers.visits4}} |

活动超过 {{fact sections.visitTiers.libraryOver}} 个的资料库，每一行都要多 {{fact sections.visitTiers.libraryExtra}} 次经过。另外还有最小长度，默认是 {{fact sections.minLengthMetres}} 米。

## 5. 几何形状

每个活动在这一段上的那部分，会被简化成一次通过。检测器挑出中心样本，也就是离其他所有活动最近的那个活动，并沿着那个活动自己的点画出路段。其他的通过，则对照这条线来衡量路段的置信度和离散程度。路段永远是有人真正骑过的路。它不是平均出来的，也从不由几个活动拼接而成。

## 6. 当一条线移动时

新的活动可能会让检测器对某个路段偏好一条略有不同的线。一条线如果横向偏移最多 {{fact sections.sidewaysWaitMetres}} 米，而且两端移动不到 {{fact sections.endWaitMetres}} 米，就会立刻重画。横向移动更远、或者端点移动更远的线，要等连续 {{fact sections.changeConfirmations}} 个活动都把它画在那里，才会改。如果一个路段的使用转移到了旁边的另一条路径上，它会跟着走，但相隔几米的两条路径，不能轮流被画出来。一起同步的活动每个只算一次，所以一次性同步的资料库，和一次一趟地同步的资料库，最后得到同一条线。

## 同一个池子

默认情况下，所有运动一起检测，所以跑者和骑手共用的一条路，会带有两者的通过记录。路段的运动类型，是在切分之后，根据这些通过记录算出来的。
