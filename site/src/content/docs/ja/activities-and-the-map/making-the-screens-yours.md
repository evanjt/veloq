---
title: 画面を自分好みにする
description: 各画面に表示されるブロックと、その順番、変更のしかた。
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

人によって欲しい画面は違います。スイマーにパワーのレーンは要りませんし、ランナーはフィードのカードごとにケイデンスを見たいわけではないでしょう。ほとんどの画面で、何を表示するかを選べます。

## 画面を編集する

設定を開き、**{{label layout.editScreens}}**を選びます。画面を選んだら、ブロックのオンとオフを切り替えたり、上下に動かしたりできます。**{{label common.done}}**で保存、**{{label common.cancel}}**で元のまま閉じる、**{{label layout.reset}}**で初期状態に戻します。

{{walk settings-edit-screens}}

{{walk tab-settings}}

画面そのものからも開けます。フィードカードの長押しメニュー、チャートの下にある「いくつのブロックが非表示か」を知らせるメモ、そしてセクション、ルート、フィットネス、アクティビティの各画面にそれぞれ入り口があります。アクティビティの入り口はヘッダーのメニューにあります。

編集できるもの:

- **セクション**と**ルート**のページ: それぞれのブロック。セクションのパフォーマンスのブロックは常に表示されます。
- **フィットネス**: そのブロック。
- **アクティビティ**: チャートは常に表示されます。ゾーンとスタットカードはオンとオフを切り替えられますが、順番は変わりません。13本のチャートレーンは、選ぶまでオフになっていて、順番も変えられます。
- **フィードカード**: 距離、時間、獲得標高。時間は常に表示されます。
- **インサイト**: 表示するカテゴリ。非表示にはできますが、並べ替えはできません。

競技を持つカテゴリ(記録、トレンド、ルート、効率のトレンド、古くなった記録、セクションの変化)を開くと、競技のセクションがあるページが出ます。ライブラリにある競技ファミリーごとにスイッチが1つあり、最初はすべてオンです。ファミリーをオフにすると、そのカテゴリとインサイトのウィジェットから、そのファミリーの行が消えます。ファミリーが1つだけのライブラリでは、スイッチは出ません。

## サマリーカード

フィードの一番上にあるカードには専用のページ、**{{label settings.summaryCard}}**があります。表示するか、スパークラインを表示するか、どの数値を載せるかを選べます。[フィード](../the-feed/)も見てください。
