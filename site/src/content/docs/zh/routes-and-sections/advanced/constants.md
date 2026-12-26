---
title: 常量
description: 路线和路段背后的每个数字，以及它是从哪个文件读出来的。
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

下面每个数字，都是在构建本站时从代码里读出来的，所以不会和应用脱节。

## 匹配路线

| 项目 | 数值 |
|---|---|
| 得 100% 分的平均距离 | {{fact matching.closeMetres}} 米 <!-- figure: the end of the score's own scale, not a tunable --> |
| 得 0% 分的平均距离 | {{fact matching.farMetres}} 米 <!-- figure: the end of the score's own scale, not a tunable --> |
| 能把一对活动归为一组的最低分 | {{fact matching.minMatchPercent}}% |
| 能进入路线的最短活动 | {{fact matching.minRouteMetres}} 米 |
| 路线内允许的最大长度差 | {{fact matching.lengthDifferencePercent}}% |
| 端点距离，以及环线的大小 | {{fact matching.endpointMetres}} 米 |

## 检测路段

| 项目 | 数值 |
|---|---|
| 邻近距离 | {{fact sections.proximityMetres}} 米 |
| 最短路段 | {{fact sections.minLengthMetres}} 米 |
| 成为路段所需的经过次数 | {{fact sections.minVisits}} |

## 路线纪录

| 项目 | 数值 |
|---|---|
| 路线中位距离周围的距离带，骑行和跑步 | {{fact routes.recordBandPercent}}% |
| 距离带，其他所有运动 | {{fact routes.recordBandOtherPercent}}% |

## 给路段计时

| 项目 | 数值 |
|---|---|
| 把用时标为估计值的投影距离 | {{fact sections.estimatedFromMetres}} 米 |
| 每个方向列出的最佳成绩数 | {{fact sections.bestEfforts}} |

## 跟随路线

| 项目 | 数值 |
|---|---|
| 活动算作加入路线的距离 | {{fact routes.joinMetres}} 米 |
| 活动算作偏离路线的距离 | {{fact routes.offRouteMetres}} 米，连续 {{fact routes.offRouteFixes}} 个位置 |
| 活动算作回到路线的距离 | {{fact routes.returnMetres}} 米 |
| 沿路线用来判断方向的距离 | {{fact routes.directionMetres}} 米 |
| 算作一次转弯的方向变化 | {{fact routes.turnDegrees}} 度 |
| 一次转弯累计计算的距离 | {{fact routes.turnWindowMetres}} 米 |
