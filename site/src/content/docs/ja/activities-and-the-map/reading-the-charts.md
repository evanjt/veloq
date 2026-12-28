---
title: グラフの読み方
description: ストリームごとに 1 本のレーン、指についてくるマーカー、インターバルの表とゾーン。
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

グラフはアクティビティの最初のタブです。アクティビティにあるストリームごとにレーンができ、レーンは共通の軸の上に積み重なります。だから、目を上から下へ滑らせるだけで、標高レーンの坂と、その下で上がっていく心拍が一緒に見えます。

## レーン

チップでレーンのオンとオフを切り替えます。

| チップ | 表示するもの |
|---|---|
| Power | ワット |
| HR | 心拍数 |
| Cad | ケイデンス。徒歩系では 1 分あたりの歩数 |
| Speed | ペース表示でないすべてのスポーツ |
| Pace | ランとウォーク、そして水泳では 100 m または 100 yd あたり | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | 勾配補正ペース。intervals.icu から |
| Elev | 標高 |
| Grade | 平滑化した勾配 |
| W'bal | W' バランス。intervals.icu から |
| Temp | デバイスの温度 |
| {{label chartTypes.airTemp}} | 気温 |
| {{label chartTypes.feels}} | 体感温度 |
| {{label chartTypes.wind}} | 風速。ドラッグした地点では風の方位も出ます |
| {{label chartTypes.gust}} | 突風の速度 |

4 つの天気レーンは、intervals.icu がそのアクティビティについて持つ天気なので、天気のないアクティビティにはこのチップがありません。Veloq は天気のサービスには問い合わせません。各レーンのタイトルは出どころで終わるので、端末の温度と天気の温度を取り違えることはありません。

チップが出るのは、そのアクティビティにストリームがあるときだけです。だから水泳に Power チップはありませんし、速度とペースが同時に出ることもありません。勾配補正ペースと W' バランスは intervals.icu から来るので、ファイル、記録、ヘルスストアから来たアクティビティにはどちらもありません。

初めて開いたときは、パワーを測れるスポーツならパワー、水泳ならペース、それ以外は心拍数が表示されます。レーンは最低 1 本はオンのままで、選んだ内容はすべてのアクティビティで保持されます。レーンを増やすと、全部が収まるように 1 本あたりの高さは縮みます。

レーンごとに、それぞれの平均線が引かれます。速度とペースの平均は、移動時間あたりの距離で計算します。そのスポーツの自動一時停止の速度より遅い区間は停止中として扱われ、ペースの線と平均から外されます。

横軸は距離か時間を選べます。

## 1 点を追いかける

グラフに指を置いて、横へドラッグします。地図上でマーカーがついてきます。先に長押しする必要はありません。上下にドラッグすれば、ページは今までどおりスクロールします。タップすると、その点が固定されます。

長いアクティビティでサンプル数がグラフのピクセル数を超えるときは、各ピクセルが最初、最小、最大、最後の値を保持します。だから、スプリントの鋭いピークがならされて消えることはありません。

グラフは全画面にでき、端末は横向きになります。**データを表示**を使うと、同じグラフが表として出ます。スクリーンリーダーが読み上げるのもこの表です。

{{walk activity-charts}}

## インターバルとラップ

レーンの下には表があります。見出しは、項目の種類によって「インターバル」か「ラップ」になり、それぞれ距離、時間、速度またはペース、心拍数、パワーが並びます。上のチップには、ゾーンごとの件数と合計時間が出ます。行をタップすると、その範囲が地図上に示されます。もう一度タップすると消えます。表は最初から開いていて、折りたたまれてはいません。

## ゾーン

1 行で、各ゾーンで過ごした時間をざっと見られます。タップすると全ページが開きます。

{{walk activity-zones}} ゾーンの境目がどこから来るのか、境目上の心拍がなぜその側に数えられるのかは、[ゾーン内の時間](../../maps-and-charts/advanced/time-in-zones/)にあります。
