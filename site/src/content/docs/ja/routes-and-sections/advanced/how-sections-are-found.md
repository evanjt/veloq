---
title: セクションの見つけ方
description: セクションとは何かについての検出器のルールを、順を追って。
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
セクションを定義するルールは 1 つです。**交通の構成がほぼ一定な、回廊の最大の区間。** このページの残りは、この一文を分解したものです。

{{diagram stretch-becomes-section}}

## 1. 証拠

すべてのトラックは、幅がおよそ {{fact sections.cellMetres}} メートルのセルのグリッドに重ねられます。検出器は、各セルについて、どのトラックがそこを通るか、そして各トラックが 1 回、2 回、3 回以上のどれで通るかを記録します。数え方は標高を考慮しているので、スイッチバックの各脚が数を膨らませることはありません。

## 2. 交通の分割

隣り合うセルは、同じトラックがそこを通り（GPS のぶれのために 1 本の違いは許します）、それらのトラックが通る回数が同じときに結ばれます。広い 1 本の道で並ぶ 2 つのセルは結ばれます。分岐は、区間を分けます。道の使われ方の頻度の変化も同じです。ロリポップ型のコースの柄の部分は 2 回通られ、輪の部分は 1 回通られるので、柄と輪は別の区間です。

分割の感度は、分岐が分岐と数えられるために担うべき交通量の割合です。既定値は {{fact sections.divergencePercent}} パーセントです。

## 3. 目に見える境界だけが残る

2 つの区間のあいだの切れ目が残るのは、その枝自体がセクションであるときだけです。マップ上で誰にも見えない切れ目は、指し示せる理由もなくセクションを終わらせてしまいます。折り返し、ループの入口、多くのアクティビティが始まったり止まったりする場所は例外で、それぞれが終わりにする目に見える理由になります。セクションのページには、両端それぞれについて残した理由が出ます。[セクションの読み方](../../reading-a-section/)で説明しているとおりです。

セクションは、作りとして重なりません。あとから重なりを取り除くことはありません。

## 4. 裏づけ

区間がセクションになるのは、十分な数のアクティビティがそこを通ったときで、その数は長さによって変わります。

| 長さ | 必要な通過回数 |
|---|---|
| {{fact sections.visitTiers.edge1}} m 未満 | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} から {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} から {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m 以上 | {{fact sections.visitTiers.visits4}} |

アクティビティが {{fact sections.visitTiers.libraryOver}} 件を超えるライブラリでは、どの行でも通過回数があと {{fact sections.visitTiers.libraryExtra}} 回多く必要です。最低の長さもあり、既定では {{fact sections.minLengthMetres}} メートルです。

## 5. 形状

各アクティビティの、その区間にあたる部分は、1 回の通過にまとめられます。検出器はメドイド、つまりほかのすべてに最も近いアクティビティを選び、そのアクティビティ自身の点に沿ってセクションを描きます。ほかの通過は、その線に対して測られ、セクションの確からしさとばらつきになります。セクションは、必ず誰かが走った土地です。平均になることも、複数のアクティビティをつなぎ合わせて作られることもありません。

## 6. 線が動くとき

新しいアクティビティが、検出器にセクションのわずかに違う線を選ばせることがあります。横に最大 {{fact sections.sidewaysWaitMetres}} メートルずれ、端が {{fact sections.endWaitMetres}} メートル未満しか動かない線は、すぐに描き直されます。横にもっと動く線や、端がもっと動く線は、{{fact sections.changeConfirmations}} 件のアクティビティが続けてその位置に描くまで待ちます。使われ方が古い道の隣の道に移ったセクションはそれについていきますが、数メートル離れた 2 本の道が、交代で描かれることはありません。いっしょに同期されたアクティビティは、1 件ずつ数えられるので、一度に同期したライブラリは、ライドごとに同期したライブラリと同じ線に落ち着きます。

## 1 つのプール

既定では、すべてのスポーツをまとめて検出するので、ランナーとライダーが共有する道には、両方の通過が載ります。セクションのスポーツは、切り出したあとの通過から決まります。
