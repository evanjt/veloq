---
title: ルートの照合のしかた
description: 2 つのアクティビティが同じルートだと判断されるしくみ。距離とパーセンテージも含めて。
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
ルートは、アクティビティ全体のグループです。2 つのアクティビティが同じグループに入るのは、下のテストをすべて通ったときです。

{{diagram ride-becomes-route}}

## テストを順に

1. **長さ。** どちらのアクティビティも、少なくとも {{fact matching.minRouteMetres}} メートルあること。
2. **似た長さ。** 2 つの長さの差が、長いほうの {{fact matching.lengthDifferencePercent}} パーセント以内であること。
3. **端点。** 一方のスタートとエンドが、もう一方のスタートとエンドから {{fact matching.endpointMetres}} メートル以内にあること。向きは、どちらでも構いません。ループ（スタートとエンドがその距離以内にあるもの）は、各スタートが、もう一方のアクティビティの経路の近くにあれば、ループのどこから始めてもよいことになっています。
4. **形。** 両方のアクティビティをリサンプリングし、それぞれをもう一方に対して測ります。

## 形のスコア

一方のアクティビティの各点について、もう一方の最も近い点までの距離を取ります。それらの距離の平均が、平均最小距離です。これを両方向で取り、2 つの結果を平均します。

スコアは、2 つの距離のあいだの直線です。

| 平均距離 | スコア |
|---|---|
| {{fact matching.closeMetres}} m 以下 | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m 以上 | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| その間 | 比例 |

{{fact matching.minMatchPercent}} パーセント以上のアクティビティは、同じグループの候補になります。{{fact matching.partialPercent}} パーセント未満の一致は部分的と呼ばれ、方向を持ちません。

## 方向

方向は、端点の 2 通りの組み合わせを比べます。スタートとスタート、エンドとエンドの組と、スタートとエンド、エンドとスタートの組です。2 つ目の組のほうが、少なくとも {{fact matching.reverseMarginMetres}} メートル近いときだけ、そのペアを逆方向と呼びます。そうでなければ同じ方向です。2 つのループは、常に同じ方向です。

## グループ

アクティビティは、連鎖でグループに入ります。A が B に、B が C に一致すれば、A が C に単独で一致するかどうかにかかわらず、3 つは 1 つのルートです。そのため、ゆるい結びつきが 1 つあるだけで、2 つのグループがつながることがあります。
