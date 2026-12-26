---
title: 新しい土地
description: アクティビティの新しい土地の数値が何を数えるか、距離ではなくタイルである理由、いつ変わるか。
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---
アクティビティは、その土地がどれだけ新しかったかを示せます。通ったところのうち、それ以前のどのアクティビティも通っていなかった部分の割合です。

{{diagram new-ground-measured}}

## 道ではなくタイル

土地は、新しい道が何メートルかでは測りません。マップはズーム {{fact maps.newGroundZoom}} の固定のタイルのグリッドに切り分けられていて、アクティビティの土地は、そのトラックが触れるタイルの集合です。線がかすめるだけのタイルも含みます。新しい土地は、それらのタイルのうち、以前のどのアクティビティも触れていなかったものの割合です。

アプリも数値の隣にそう書いています。「{{label activity.explanations.newGround}}」

グリッドが固定なので、タイルの境界がどこに来るかで、近くの 2 本の道が同じタイルを共有するかが決まります。並行する 2 本の通りが 1 つのタイルに入ることがあり、その場合 2 本目は新しいと数えられません。逆に 1 本の通りが境界をまたいで 2 つのタイルに触れることもあります。この数値は、グリッドに対するカバー率の尺度で、そのとおりのものです。

## 順番が大事

アクティビティは、開始した順に取り上げられます。最初のアクティビティはすべて新しく、それ以降の各アクティビティは、その前のすべてと照らして測られます。そのため、アクティビティの数値は、そのアクティビティだけでなく、それ以前のライブラリ全体によって決まり、ライブラリが変わるたびに、全体としてやり直されます。

アクティビティを削除すると、数値は消去されてやり直しになります。そのアクティビティだけが通っていた土地は、その後のアクティビティにとって新しくなるからです。

## カードの表示

アクティビティの統計には、**{{label activity.stats.newGround}}** がパーセントで、切り捨てて表示され、その下に **{{label activity.stats.newGroundTiles}}** と **{{label activity.stats.newGroundNewTiles}}** が出ます。

{{walk activity-new-ground}}

保存されたトラックがないアクティビティには、数値がありません。トラックが読めないもの、有効な点がないものにも数値はなく、後のアクティビティの比較対象になる土地にも加わりません。
