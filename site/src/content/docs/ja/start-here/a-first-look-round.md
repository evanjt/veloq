---
title: まずはひと通り見て回る
description: 5つのタブ、それぞれにあるもの、設定の場所。
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

どこから入ってきても、画面の下には同じ5つのタブが並んでいます。それぞれに何があるかを紹介します。案内人がいなくても困りませんが、先に知っておくとタップの回数が減ります。

## {{label navigation.feed}}

{{walk tab-feed}}

アクティビティが新しい順に並びます。1件ごとにカードになっていて、地図、距離、時間、そして各ゾーンで過ごした時間を示すバーが付いています。下に引っ張ると同期します。検索欄に入力すれば名前で探せ、フィルターを開くと日付、距離、時間、種目、ラベルで絞り込めます。カードをタップするとアクティビティが開き、長押しするとメニューが出ます。

## {{label navigation.map}}

{{walk tab-map}}

すべてのアクティビティを1枚の地図に表示します。近い点はまとまり、ズームするとトラックが描かれます。ヒートマップはここにあり、Veloq がセクションを見つけたあとはセクションもここに表示されます。[地図とグラフ](../../maps-and-charts/)を見てください。

## {{label navigation.fitness}}

{{walk tab-fitness}}

スワイプで切り替える4つのページがあります。**Fitness**(フィットネスと疲労の推移)、**Calendar**、**Performance**(各時間でのベストエフォート)、**Trends** です。[フィットネスの科学](../../fitness/)を見てください。intervals.icu のアカウントもウェルネスのソースもないライブラリは、どちらも要らない **Calendar** で開きます。

## {{label navigation.insights}}

{{walk tab-insights}}

知っておく価値のあることが、短いリストになって並びます。スマホ上で動くルールが選んだもので、たとえばセクションの新記録、フィットネスの節目、今週と先週の比較などです。ルートとセクションの一覧もあります。[ルートとセクション](../../routes-and-sections/)を見てください。

## {{label navigation.settings}}

{{walk tab-settings}}

行は目的別にまとまっています。**{{label settings.groupShows}}**、**{{label settings.groupCollects}}**、**{{label settings.groupKeeps}}** で、最後のグループにはルートとセクション、バックアップ、リンクしたパソコン、インポートが入っています。アカウントは一番上の行です。下の方にある **{{label settings.appTour}}** はアプリの短いツアーをもう一度見られ、**{{label settings.releaseNotes}}** では変更点を確認できます。

## ここから先は

- よく走る、またはよく漕ぐセクションを1つ選んで、そのページを開いてみましょう。
- 必要になる前に、[バックアップ](../../data/)をオンにしておきましょう。
- ソースを追加したくなったら、[始め方](../ways-in/)に戻ってきてください。
