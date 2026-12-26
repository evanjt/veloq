---
title: 定数
description: ルートとセクションの裏にあるすべての数値と、それを読み取るファイル。
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---
以下の数値は、このサイトをビルドするときにコードから読み取るので、アプリとずれることはありません。

## ルートの照合

| 項目 | 値 |
|---|---|
| 100% のスコアになる平均距離 | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| 0% のスコアになる平均距離 | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| 2 つのアクティビティをグループにできる最低スコア | {{fact matching.minMatchPercent}}% |
| ルートに入れる最短のアクティビティ | {{fact matching.minRouteMetres}} m |
| ルート内での最大の長さの差 | {{fact matching.lengthDifferencePercent}}% |
| 端点の距離、およびループの大きさ | {{fact matching.endpointMetres}} m |

## セクションの検出

| 項目 | 値 |
|---|---|
| 近接 | {{fact sections.proximityMetres}} m |
| 最短のセクション | {{fact sections.minLengthMetres}} m |
| セクションになるための通過回数 | {{fact sections.minVisits}} |

## ルートの記録

| 項目 | 値 |
|---|---|
| ルートの中央値を囲む距離の幅（サイクリングとランニング） | {{fact routes.recordBandPercent}}% |
| 距離の幅（そのほかのすべてのスポーツ） | {{fact routes.recordBandOtherPercent}}% |

## セクションのタイム計測

| 項目 | 値 |
|---|---|
| タイムを推定とみなす投影距離 | {{fact sections.estimatedFromMetres}} m |
| 方向ごとに一覧するベストエフォートの数 | {{fact sections.bestEfforts}} |

## ルートをたどる

| 項目 | 値 |
|---|---|
| アクティビティが合流する距離 | {{fact routes.joinMetres}} m |
| アクティビティがルートから外れる距離 | {{fact routes.offRouteMetres}} m、{{fact routes.offRouteFixes}} 回の位置が続いたとき |
| アクティビティが戻る距離 | {{fact routes.returnMetres}} m |
| 方向を決める、ルートに沿った距離 | {{fact routes.directionMetres}} m |
| ターンとみなす進行方向の変化 | {{fact routes.turnDegrees}} 度 |
| ターンを合算する距離 | {{fact routes.turnWindowMetres}} m |
