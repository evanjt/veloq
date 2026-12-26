---
title: 什么时候一个用时算纪录
description: 为什么一个活动在某条路线或某个路段上创下了或没有创下个人纪录。
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

你在某条路线或某个路段上骑得比以前快，却没有拿到纪录，或者你以为会更慢的一次活动反而有了纪录。这一页说明哪些用时算数，以及为什么。

{{diagram effort-counts-for-record}}

纪录，是你在一个方向、一种运动里最快的那次有效成绩。另一个方向，或者另一种运动里的活动，各自单独排名。

距离带之外的一次通过不参与排名。圈表会把它标为“Outside the distance band”，它仍然留在列表里。

一次用时是在录制没有覆盖的路段上投影出来的通过，会被画出来，但只有当这个方向上没有任何一次通过是在实地计时的，它才参与排名。否则它排在顺序之外，所以它不会占据比保持纪录的那次通过更靠前的名次。

{{walk section-laps-outside-band}}

## 在路段上

每一次有计时的通过都算数。当你到达路段两端的每道门，也就是起点处横跨线的一道和终点处的一道，这次通过就有了计时。从未到达两道门的通过没有用时，所以会被画出来，但不参与排名。[读懂一个路段](../../reading-a-section/)说明了中途停下的通过是怎么处理的。

路段没有距离限制，因为它的两道门已经固定了计时的路程。

## 在路线上

路线是按整个活动计时的，所以抄了近路的活动，靠少骑一段路就能打破纪录。为了防止这种事，一次尝试只有在它的距离接近路线的常规距离时，才计入路线的纪录。

常规距离，是这条路线在这种运动和这个方向上所有尝试距离的中位数。它周围的距离带，骑行和跑步是 {{fact routes.recordBandPercent}}%，其他所有运动是 {{fact routes.recordBandOtherPercent}}%。边界上的算在内。

比如，一条环线的尝试中位数是 40 公里，骑自行车的话，距离带就是 38 到 42 公里。 <!-- figure: a worked example at the current band; the band itself is the fact above -->

| 尝试 | 距离 | 是否算数 |
|---|---|---|
| 抄了近路 | 38.5 公里 | 不算，在距离带之外，所以会画出来，但永远不会拿到纪录 <!-- figure: an attempt in the worked example --> |
| 照常骑 | 40.2 公里 | 算 <!-- figure: an attempt in the worked example --> |
| 稍微绕了一下 | 41 公里 | 算 <!-- figure: an attempt in the worked example --> |
| 绕了远路 | 43 公里 | 不算 <!-- figure: an attempt in the worked example --> |

距离带之外的尝试仍然在你的列表里，有它自己的用时。只是它不能成为你的纪录。

一条路线在这种运动和这个方向上，还需要至少三次有效的出行，其中任何一次才能算纪录。两次里更快的那次还不算。同一次出行的副本只算一次。路线页面、动态、通知和洞察都用这条规则。路段没有这样的下限。

## 平局和一次的两圈

两次用时相同的成绩，较早的排在前面，因为它先创下了这个成绩。同一次出行里的两圈，按骑行的先后顺序排名。

## 规则改变时

当某个版本改变了什么算作一次通过，应用会在下一次打开时重新统计每个路段，并在新的数字准备好之前显示旧的数字。
