---
title: ルートとセクション、5 分でわかる
description: ルートとセクションとは何か、アプリのどこにあるか、最初にやっておきたい 2 つのこと。
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Settings の **{{label settings.routesAndSections}}** を開くと、Veloq が見つけたものが見られます。このページの内容はすべて、すでに同期したアクティビティから作られています。

{{walk settings-routes-and-sections}}

## ルート

ルートとは、同じ道を通ったアクティビティのグループです。2 つのアクティビティが同じルートになるのは、{{fact matching.minMatchPercent}} パーセント以上重なっていて、長さの差が {{fact matching.lengthDifferencePercent}} パーセント以内で、どちらも {{fact matching.minRouteMetres}} メートル以上ある場合です。向きは関係ありません。日曜のいつものループを時計回りに走っても、逆向きに走っても、同じルートです。

**{{label narrow.climb}}** ボタンは、獲得標高でリストを絞り込みます。一度に使える指標は 1 つです。**{{label narrow.climbTotal}}** は、代表アクティビティの獲得標高が範囲内に入るルートを残します。単位はメートルで、ヤード・ポンド法ではフィートです。**{{label narrow.climbPerKm}}** は、獲得標高をそのアクティビティの長さで割った値が範囲内のルートを残します。単位は 1 キロメートルあたりのメートルで、ヤード・ポンド法では 1 マイルあたりのフィートです。1 キロメートル未満のアクティビティには 1 キロメートルあたりの値がないので、その範囲を設定している間、そのルートは除かれます。獲得標高のないルートは、獲得標高の範囲を設定している間は常に除かれます。もう一方の指標を選ぶと、それまでの範囲はクリアされます。

**{{label routes.filters}}** をタップすると、絞り込みパネルが開きます。**Within** ボタンは 5 から 50 キロメートルまでで、いまいる場所から選んだ距離以内のルートを残します。位置情報が必要で、許可するまではパネルが許可を求めます。**{{label narrow.usualTime}}** は、いつもその時間帯で走るルートを残します。**{{label narrow.months}}** は、選んだ月に走るルートを残します。12 か月のどの組み合わせでも選べます。**{{label narrow.length}}** は、長さの範囲でルートを残します。獲得標高、長さ、いつもの時間、月は、一度に 1 つだけ開きます。

パネルを閉じると、設定したフィルターが、リストの上にチップとして表示されます。チップの×をタップすると、そのフィルターだけが外れます。2 つ以上設定していると、**{{label narrow.clearAll}}** ですべて外せます。

{{walk insights-routes}}

## セクション

セクションとは、複数のアクティビティが共有している道の一部です。Veloq は、ある区間を何度か通っていないと、セクションとは呼びません。区間が短いほど必要な回数が増え、長い区間は {{fact sections.visitTiers.visits4}} 回、短い区間は {{fact sections.visitTiers.visits1}} 回です。アクティビティが {{fact sections.visitTiers.libraryOver}} 件を超えるライブラリでは、さらに {{fact sections.visitTiers.libraryExtra}} 回必要です。一覧表は[セクションの見つけ方](../advanced/how-sections-are-found/)にあります。

各セクションは、実際の軌跡を 1 本だけ保持します。あなた自身のアクティビティのどれかが通った線で、複数のアクティビティの平均になることはありません。

**{{label narrow.climb}}** ボタンは、獲得標高でリストを絞り込みます。一度に使える指標は 1 つです。**{{label narrow.climbTotal}}** は、各行に表示されている数値を使います。登るセクションならその獲得標高、下るセクションならその下り、どちらでもないセクションなら大きいほうです。単位はメートルで、ヤード・ポンド法ではフィートです。**{{label narrow.climbGrade}}** は、セクションの平均勾配をパーセントで、符号つきで使います。そのため、下りの勾配はマイナスになります。選んだ指標の値がないセクションは、その範囲を設定している間は除かれます。もう一方の指標を選ぶと、それまでの範囲はクリアされます。メートル法かヤード・ポンド法かは、[表示、単位、言語](../../activities-and-the-map/display-units-and-language/)の設定に従います。

**{{label routes.filters}}** をタップすると、ルート一覧と同じ絞り込みパネルが開きます。**Within** ボタンは 5 から 50 キロメートルまでで、いまいる場所から選んだ距離以内のセクションを残します。位置情報が必要です。**{{label narrow.faster}}** と **{{label narrow.slower}}** は、直近3回の走りがそのセクション自身のばらつきを超えてその方向に動いた、6回以上走ったセクションを残します。2 つのうち設定できるのは 1 つだけです。その下の注記には、次のように書かれています: {{label narrow.trendNote}}。**{{label narrow.kindAll}}**、**{{label narrow.kindClimbs}}**、**{{label narrow.kindDescents}}** は、すべてのセクション、登るものだけ、下るものだけを残します。**{{label narrow.lastDone}}** は、過去 7、30、90、365 日以内に走ったセクションを残します。獲得標高、長さ、最後に走った日は、一度に 1 つだけ開きます。

パネルを閉じると、設定したフィルターが、リストの上にチップとして表示されます。チップの×をタップすると、そのフィルターだけが外れます。2 つ以上設定していると、**{{label narrow.clearAll}}** ですべて外せます。

{{walk insights-sections}}

## 最初にやっておきたい 2 つのこと

1. よく走るセクションを開いて、ベスト記録を見てみましょう。このページが何のためにあるのか、いちばん早く分かります。
2. 見分けやすい名前を付けましょう。名前の変更は、セクションのページにあります。

## おかしいと思ったら

長すぎる、短すぎる、駐車場まで飲み込んでしまったセクションは、手で直せます。[セクションを直す](../fixing-a-section/)を見てください。地図全体がおかしいときは、まず設定を見てください。それぞれの設定の意味は[チューニング](../advanced/tuning/)にあります。

Settings でルートのマッチングをオフにすると、Veloq はアクティビティのグループ化をやめます。すでに見つけたものは、そのまま残ります。
