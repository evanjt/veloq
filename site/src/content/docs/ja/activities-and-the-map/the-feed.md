---
title: フィード
description: 最初のタブにあるアクティビティの一覧、その一番上のカード、そして各カードに載っているもの。
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

**{{label navigation.feed}}** タブは、Veloq を開いたときに最初に出てくる画面です。新しい順に、同期した分だけさかのぼって並びます。

{{walk tab-feed}}

## 一覧

スクロールすると、古いアクティビティが読み込まれます。下に引っ張ると Veloq が同期します。記録ボタンは下にスクロールすると邪魔にならないよう引っ込み、上にスクロールすると戻ってきます。

## サマリーカード

一番上には、メインの数値が 1 つと、指でなぞれる線が載ったカードがあります。右上の小さなボタンには期間が表示され、1W、1M、3M、6M、1Y のどれかです。タップすると次の期間に進み、1Y の次は 1W に戻ります。開いたときは 1M です。カードの線の下には、小さめの数値が最大 4 つ並びます。どれかをタップするとそのグラフが開きます。どの数値を表示するかは、設定の **{{label settings.summaryCard}}** で選べます。 <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

接続しているどのソースにも心拍変動、安静時心拍数、体重がない場合、それらの数値は空欄で表示されず、省かれます。

フィットネスのソースがないライブラリには描くものがないので、カードの先頭には今週の時間(時間と分)が出て、その横に今週のアクティビティ数と体重が並びます。線はありません。アクティビティのない週は 0 min と表示されます。フィットネスもなく、ライブラリも空の場合は、カードは非表示になります。**{{label settings.summaryCard}}** で自分のメイン数値を選べば、その選択が優先されます。

## カード

アクティビティ 1 件が、カード 1 枚になります。

- 走ったルートの画像。GPS がない場合は画像の代わりに、小さめのカードになります。
- 種目、名前、日付。intervals.icu 以外から来た場合は、ソースの名前も載ります。
- 距離、移動時間、獲得標高。ゼロの数値は省かれます。
- 各ゾーンで過ごした時間のバー(最大 7 つ)。その種目にパワーがあればパワーで、なければ心拍数で分けます。
- 平均ペース(ラン、ウォーク、ハイク、スイムのみ)が先頭で、そのあとに負荷、平均心拍数、平均パワーが続きます。

カードには 2 つのチップが付くことがあります。1 つは、ルートで記録を出したこと、またはベストからどれだけ遅れたかを示します。もう 1 つは、そのアクティビティのセクションが記録または自己改善だったことを示します。どちらもタップすると、アクティビティのその部分が開きます。

筋トレのセッションには、地図の代わりに鍛えた筋肉のカードが出ます。ダウンロードに失敗したときは、カードにその旨と再試行ボタンが表示されます。

## カードを長押し

カードを長押しするとメニューが開きます。詳細を見る、共有、カードの数値の編集、そのアクティビティだけの地図スタイルの選択、3D 地形の切り替え、そしてすべてを初期状態に戻す操作です。共有が出るのは intervals.icu がそのアクティビティに名前を付けているときだけで、共有されるのはそのページのリンクです。

## 初めての起動

ライブラリが空のときは、フィードが何を待っているのかを教えてくれます。最初のダウンロード、サインイン、一時停止中の同期、またはまだ何もないこと、のどれかです。どの場合にも、次の一歩に進むためのボタンがあります。

## フィードにないもの

フィードにカレンダーはありません。今日の予定のワークアウトはインサイトの最初のページに、1 年分のカレンダーはフィットネスにあります。合計の行もなく、あるのはフィルター中の件数だけです。[アクティビティを探す](../finding-an-activity/)を参照してください。
