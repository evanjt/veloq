---
title: ルートをたどる
description: 保存したルート上のどこにいるかをスマホがどう知るか、そして「ルート上」「ルートから外れた」「戻った」の意味。
sidebar:
  order: 6
translatedFrom: 17acafc4fe1dcc49028f2a605589594ba8db77a3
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
保存したルートを選んで、走ってみましょう。スマホは、位置を受け取るたびに4つの問いに答えます。どこまで進んだか、あとどれだけ残っているか、ラインからどれだけ離れているか、どちら向きに進んでいるか。

## ルート上

ルートから {{fact routes.joinMetres}} メートル以内の最初の位置で、ルートに**合流**します。それまでは、スタートへ向かっているだけです。

{{gallery followed-route on-route}}

## ルートから外れる

ラインから {{fact routes.offRouteMetres}} メートルより離れた位置が {{fact routes.offRouteFixes}} 回続くと、**外れた**ことになります。GPS はふらつくので、1回だけ外れた位置は数えません。

{{gallery followed-route off-route}}

もう一度 {{fact routes.returnMetres}} メートル以内に入ると、**戻った**ことになります。

{{gallery followed-route back-on-route}}

## どちら向きか

ルートに沿って {{fact routes.directionMetres}} メートル進んだところで、Veloq は、保存されたときと同じ向きに進んでいるのか、逆向きなのかを判断します。

## ターン

ターンとは、進行方向が {{fact routes.turnDegrees}} 度以上変わることで、最大 {{fact routes.turnWindowMetres}} メートルぶんのルートで合算します。ヘアピンは2つではなく1つのターンです。ターンは簡略化したラインの上で数えます。生のトラックは細かく揺れていて、走る人の感覚よりずっと多くのターンを報告してしまうからです。
