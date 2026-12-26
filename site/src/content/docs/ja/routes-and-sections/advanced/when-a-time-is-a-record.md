---
title: タイムが記録になるとき
description: ルートやセクションを前より速く走ったのに記録にならなかった、あるいは遅いと思ったアクティビティがなったのはなぜか。どのタイムが数えられるか、その理由。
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
ルートやセクションを前より速く走ったのに、記録にならなかった。あるいは遅いはずのアクティビティが記録になった。このページでは、どのタイムが数えられるか、そしてその理由を説明します。

{{diagram effort-counts-for-record}}

記録とは、1 つの方向、1 つのスポーツについての、数えられた中でいちばん速い努力です。逆方向のアクティビティや、別のスポーツのアクティビティは、それ自身で順位が付きます。

距離の幅の外にある通過には、順位が付きません。ラップの表には「Outside the distance band」と表示され、一覧には残ります。

記録が覆っていなかった土地に投影して出したタイムの通過は描かれますが、順位が付くのは、その方向に、土地で実測された通過がないときだけです。それ以外では順位の外に置かれるので、記録を持つ通過より上の順位を取ることはありません。

{{walk section-laps-outside-band}}

## セクションの場合

計測されたすべての通過が数えられます。通過が計測されるのは、セクションの両端にあるゲート、つまりスタートのラインとフィニッシュのラインの両方に届いたときです。両方のゲートに届かない通過にはタイムがないので、描かれますが順位は付きません。手前で止まった通過の扱いは、[セクションを読む](../../reading-a-section/)にあります。

セクションには距離の制限がありません。2 つのゲートが、計測される土地を決めるからです。

## ルートの場合

ルートは、アクティビティ全体で計測されるので、角を切ったアクティビティは、短い距離を走るだけで記録を破ってしまいます。それを防ぐため、挑戦がルートの記録として数えられるのは、その距離がルートの通常の距離に近いときだけです。

通常の距離は、そのスポーツと方向でのルートの挑戦の距離の中央値です。その周りの幅は、サイクリングとランニングでは {{fact routes.recordBandPercent}}%、そのほかのすべてのスポーツでは {{fact routes.recordBandOtherPercent}}% です。端は含まれます。

たとえば、挑戦の中央値が 40 km のループをバイクで走る場合、幅は 38 から 42 km です。<!-- figure: a worked example at the current band; the band itself is the fact above -->

| 挑戦 | 距離 | 数えられるか |
|---|---|---|
| 近道した | 38.5 km | いいえ。幅の外なので、描かれるが、記録にはならない <!-- figure: an attempt in the worked example --> |
| いつもどおり走った | 40.2 km | はい <!-- figure: an attempt in the worked example --> |
| 少し寄り道した | 41 km | はい <!-- figure: an attempt in the worked example --> |
| 大回りした | 43 km | いいえ <!-- figure: an attempt in the worked example --> |

幅の外の挑戦も、自分のタイムつきで一覧には残ります。ただし、記録にはなれません。

ルートでは、そのスポーツと方向で、数えられた走行が少なくとも 3 回になるまで、どれも記録になりません。2 回のうち速いほうは、まだ記録ではありません。同じ走行のコピーは 1 回として数えます。ルートのページ、フィード、通知、インサイトは、すべてこのルールを使います。セクションには、そうした最小回数はありません。

## 同タイムと 2 周

同じタイムの 2 つの努力は、先に基準を作った古いほうが上位になります。1 回の走行の 2 つのラップは、走った順に順位が付きます。

## ルールが変わるとき

リリースで、何を通過として数えるかが変わると、アプリは次に開いたとき、すべてのセクションを数え直し、新しい数が揃うまで古い数を表示します。
