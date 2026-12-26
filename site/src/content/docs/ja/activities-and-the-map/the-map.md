---
title: 地図
description: すべてのアクティビティを一枚の地図に。フィルター、レイヤー、タップしたときの動き、そして地点の下を通ったものの一覧。
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---
**{{label navigation.map}}** タブでは、すべてのアクティビティを一枚の地図で見られます。

{{walk tab-map}}

## 見えるもの

アクティビティはそれぞれ、競技の色の点で表示されます。ランニングのループとサイクリングのループは見た目が違います。近くにある点は、件数つきのひとつにまとまります。点は古くなるほど薄くなり、最近のものは濃い色、1年以上前のものは3分の1ほどの濃さです。街ひとつぶんの幅くらいまでズームすると、トラックが描かれます。地図は全期間で開き、前回の位置から始まります。

## フィルター

下のシートには高さが2段階あります。下げた状態では、件数つきの競技チップ、期間、件数の行が出ます。**{{label mapScreen.showFilters}}** で上げると、名前検索と、日付、距離、時間、獲得標高のスライダーが加わります。スライダーは、つまみから指を離したときにフィルターが動きます。**{{label mapScreen.applyFilterToHeatmap}}** は、フィルターをヒートマップにも効かせるかどうかの設定です。オンなら、ヒートマップはフィルターに残ったアクティビティだけを表示します。オフなら、点とトラックはフィルターに従いますが、ヒートマップはライブラリ全体を表示します。ヒートマップが設定でオフ、または **{{label maps.layers}}** で非表示のあいだは、このスイッチは薄く表示され、理由も出ます。

ルートの照合がオンで、ライブラリにルートか区間があるときは、期間の行の最後に **{{label settings.routesAndSections}}** が付き、ルートの一覧が開きます。

- **期間:** 全期間、今年、6か月、3か月、1か月、1週間。
- **日付:** 日単位の自由な範囲です。選ぶと期間ボタンがその名前になります。期間を選び直すと置き換わります。
- **距離と時間:** 下限と上限があり、選んだ競技の中で最短から最長までの範囲です。ヤード・ポンド法の設定ではマイル表示になります。
- **獲得標高:** 獲得標高ボタンでは、フィードと同じように、1本のバーに対して「合計」と「キロあたり」(ヤード・ポンド法では1マイルあたり)を選べ、両方を組み合わせることもできます。獲得標高のないアクティビティや、キロあたりで1キロメートル未満のアクティビティは、バーを設定しているあいだは除外されます。下げたシートでは、設定中の獲得標高が表示され、ほかの非表示フィルターと一緒に解除できます。獲得標高を持つアクティビティが一つもないときは、ボタン自体が出ません。
- **名前:** 一致は最大5件です。ひとつ選ぶと、地図がそこへ移動してポップアップが開きます。

件数の行は「40 activities · 38 on the map」のように表示されます。タップすると、GPSがないものとまだダウンロード中のものがそれぞれ何件かがわかります。 <!-- figure: an example of the count line, not a stored figure -->

## レイヤー

**{{label maps.layers}}** を開くと、ライト、ダーク、衛星写真が並んで表示され、1 回のタップで好きな地図スタイルになります。衛星写真はオフラインでは選べません。その下で、3D 地形、アクティビティ、セクション、ヒートマップ、ルートをオン・オフでき、それぞれの色の意味の凡例も出ます。**{{label maps.fitAll}}** もここにあります。ルートは最初はオフです。アクティビティ、ヒートマップ、ルートは次回以降も設定が残ります。セクションと3Dは残りません。

{{walk map-layers}}

セクションは、近くまでズームインすると自動でオンになり、ズームアウトするとオフになります。自分で切り替えるまでは、この動きが続きます。ルートマッチングがオンになっている必要があります。

ほかの丸いボタンは、現在地へ一度だけ移動、回転した地図を北向きに戻す操作です。3D 地形は、見ている地図を傾けます。

## 地図をタップしたとき

- クラスターは、中身が見えるところまでズームインします。
- 同じ場所の点は、扇状に広がります。
- アクティビティ、セクション、ルートはポップアップが開きます。タップした下に複数のセクションがあるときは、どれにするか聞かれます。

## 地点の下を通ったもの

ヒートマップをオンにして、トラックが描かれるところまでズームインしたら、何もない地図の部分をタップしてください。そこを通ったものの一覧が出ます。シートの見出しは **{{label mapScreen.underPoint}}** で、アクティビティはルート別、セクション別、「ルートに入っていないもの」に分かれます。グループが2種類あるときは、フィルターで片方を選びます。グループを選ぶとそのトラックが描かれ、矢印を押すとルートやセクションが開きます。

シートに並ぶのは最大500件、描かれるトラックは最大100本です。見つかった数より描いた数が少ないときは「of」で示されます。タップした位置は周囲のわずかな距離も含めて数えるので、道のすぐ横をタップしても道が見つかります。 <!-- figure: the limits in persistence/under_point.rs -->

## ヒートマップ

レイヤーからオンにできます。オフにしてタイルを消すなら、設定の「マップ」から行います。ヒートマップは、あなた自身のトラックからスマホの上で描かれます。描き方と色の意味は [the heatmap](../../maps-and-charts/advanced/the-heatmap/) にあります。地図スタイル、衛星画像、3Dについては [map styles and satellite coverage](../../maps-and-charts/advanced/map-styles-and-satellite/) と [3D terrain](../../maps-and-charts/advanced/terrain-3d/) をどうぞ。一度見た地図はオフラインでも使えるように残ります。詳しくは [offline maps](../../maps-and-charts/advanced/offline-maps/) です。
