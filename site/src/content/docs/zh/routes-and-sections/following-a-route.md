---
title: 跟随路线
description: 手机如何知道你在已保存路线上的位置，以及“在路线上”“离开路线”和“回到路线”分别指什么。
sidebar:
  order: 5
translatedFrom: 37890105e98add70172cf68bbc04a079235bebfe
claims:
  - says: Each fix is matched against a window of the route around the last match, so a route that crosses itself is followed along and not across.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs
  - says: An activity joins the route at its first fix within the join distance, and is off it after a run of fixes beyond the off-route distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#OFF_ROUTE_FIXES
  - says: The direction is decided once the activity has covered the direction distance along the route.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#DIRECTION_M
  - says: A turn is a heading change over the turn angle, added up across the turn window, measured on the simplified line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#TURN_MIN_ANGLE_DEG
---

选一条已保存的路线，然后骑上去。手机对收到的每个位置都会回答四个问题：你走了多远，还剩多远，你偏离这条线多远，以及你是朝哪个方向骑的。

## 在路线上

你在离路线 {{fact routes.joinMetres}} 米以内的第一个位置就**加入**了这条路线。在那之前，你只是在骑往起点的路上。

{{gallery followed-route on-route}}

## 离开路线

当连续 {{fact routes.offRouteFixes}} 个位置都离这条线超过 {{fact routes.offRouteMetres}} 米时，你就**离开**了路线。偶尔一个跑偏的位置不算，因为 GPS 会漂移。

{{gallery followed-route off-route}}

当你再次回到 {{fact routes.returnMetres}} 米以内时，就**回到**了路线上。

{{gallery followed-route back-on-route}}

## 哪个方向

沿路线走了 {{fact routes.directionMetres}} 米之后，Veloq 会判断你是按保存时的方向骑，还是反方向骑。

## 转弯

转弯是航向变化达到 {{fact routes.turnDegrees}} 度或更多，在最多 {{fact routes.turnWindowMetres}} 米的路线上累加得出。发夹弯算一个转弯，不是两个。转弯是在简化后的线上计数的，因为原始轨迹会来回抖动，报出的转弯会比骑行者实际感受到的多得多。
