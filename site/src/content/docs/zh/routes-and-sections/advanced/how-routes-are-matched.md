---
title: 路线是怎么匹配的
description: 一对活动如何被判定为同一条路线，包括用到的距离和百分比。
sidebar:
  order: 2
translatedFrom: e3cdf5c1323e4bfb9e164fc202282aca72cc59ba
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

路线是一组完整的活动。当一对活动通过下面所有的测试时，它们就会被放进同一组。

{{diagram ride-becomes-route}}

## 按顺序的测试

1. **长度。** 每个活动至少 {{fact matching.minRouteMetres}} 米长。
2. **长度相近。** 两者的长度相差不超过较长那个的 {{fact matching.lengthDifferencePercent}}%。
3. **端点。** 一个活动的起点和终点，要在另一个活动起点和终点的 {{fact matching.endpointMetres}} 米以内，正反方向都可以。环线的起点和终点彼此都在这个距离以内，它可以从环上任何一点开始，只要每个起点都靠近另一个活动的路径。
4. **形状。** 两个活动都重新采样，各自拿来和对方比较。

## 形状得分

对一个活动的每个点，取到另一个活动最近点的距离。这些距离的平均值，就是平均最小距离。两个方向都算一遍，再把两个结果取平均。

得分是在两个距离之间的一条直线：

| 平均距离 | 得分 |
|---|---|
| {{fact matching.closeMetres}} 米或更短 | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} 米或更长 | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| 之间 | 按比例 |

得分达到或超过 {{fact matching.minMatchPercent}}% 的活动，是同一组的候选。低于 {{fact matching.partialPercent}}% 的匹配称为部分匹配，不带方向。

## 方向

方向比较两种端点配对：起点对起点、终点对终点，与起点对终点、终点对起点。只有当第二种配对更近至少 {{fact matching.reverseMarginMetres}} 米时，才判定为反向。否则就说同向。两条环线总是同向。

## 分组

活动是一环扣一环地加入一组的：如果 A 匹配 B，B 匹配 C，那么三个都是同一条路线，不管 A 自己和 C 是否匹配。所以一个松散的环节，就可能把两组连在一起。
