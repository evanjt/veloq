---
title: フィットネス、疲労、フォームの読み方
description: フィットネスのグラフにある3本の線の意味、フォームのゾーンの読み方、カレンダーと週カードで加わること。
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

{{label fitnessScreen.fitnessAndFatigue}} のグラフは {{label fitnessScreen.places.fitness}} ページの先頭にあり、多くの人が Veloq を開く目的になっています。

{{walk tab-fitness}}

## 3つの数字

- **フィットネス**は、トレーニング負荷を長めの期間で平均したものです。intervals.icu が別の値を示さない限り {{fact fitness.defaultDays.fitness}} 日です。ゆっくり上がり、ゆっくり下がります。あなたが積み上げてきたものです。
- **疲労**は、同じ負荷を短い期間で平均したものです。{{fact fitness.defaultDays.fatigue}} 日です。きつい1週間のあとに跳ね上がり、休むと下がります。いま抱えているものです。
- **フォーム**は、フィットネスから疲労を引いた値です。プラスなら、積み上げたより抱えている分が少ない状態です。マイナスなら、積み上げた分を削っている状態です。

3つとも intervals.icu の数字で、intervals.icu が持っている負荷から計算されています。Veloq はそのまま表示するだけで、何も加えません。intervals.icu にないアクティビティは、どの数字も動かしません。intervals.icu を使わないライブラリには、フィットネスのグラフはありません。

## ゾーン

線の下にあるフォームのグラフは、ゾーンごとに色が付いています。

- **{{label formZones.highRisk}}**、大きくマイナス: 積み上げたフィットネスに対して疲労が大きい状態です。
- **{{label formZones.optimal}}**: きついトレーニングをこなすのに、ふつう向いている範囲です。
- **{{label formZones.greyZone}}**、ゼロ付近: 疲れてもいないし、フレッシュでもありません。
- **{{label formZones.fresh}}**: 休めていて、レースに向けて準備ができています。
- **{{label formZones.transition}}**: 休みすぎて、フィットネスが落ちている可能性が高い状態です。

正確な境界値と計算方法は、[フィットネス、疲労、フォーム](../advanced/fitness-fatigue-and-form/)にあります。これらは目安であって、決まりではありません。ゾーンの境目でも元気な人は多く、真ん中でもしんどい人はいます。

{{label settings.display}} 設定の **{{label settings.formDisplay}}** では、フォームを数値で読むか、フィットネスに対する割合で読むかを選べます。**{{label settings.formDisplayAuto}}** は intervals.icu のプロフィールに従い、プロフィールがなければ数値で表示します。

## 1日を読む

グラフに沿ってドラッグすると、どの日でも読み取れます。期間の下にある小さなグリッドは直近1年で、1マスが1日です。色の付いたマスが、選んだ期間です。そこを押すかドラッグすると、期間の表示の代わりに、その日の日付、アクティビティ、移動時間が出ます。その行をタップするとその日が開きます。その日に複数のアクティビティがあれば、どれを開くか選べます。×印を押すと期間の表示に戻ります。

**{{label fitnessScreen.rampRate}}** は、intervals.icu が示す、過去1週間でフィットネスがどれだけ変わったかです。急な上昇はけがのもとなので、きつい週が続いたあとは気にかけてください。

**{{label fitnessScreen.understandingMetrics}}** をタップすると、使われている日数と数字の出どころが見られます。なぜそれが大切かは、[誰の数字か](../whose-number-it-is/)で説明しています。

## カレンダーページ

**{{label fitnessScreen.places.calendar}}** では、同じ週を別の角度から見られます。

- **週カード**は、今週、今月、またはもっと長い期間を、その直前の同じ長さの期間と比べます。アクティビティ数、時間、距離、負荷が並びます。両方の期間がスマホに全部そろっているときだけ、矢印が出ます。
- **アクティビティカレンダー**は最大1年分の日々を、合計の移動時間で色分けして表示します。触ってドラッグすると、その日のフィットネス、疲労、フォーム、睡眠、体重が読めます。
- **年の比較**は、今年と昨年を月ごとに並べます。

範囲の一部がまだダウンロードされていないというメッセージが出たら、タップしてください。履歴シートから残りを取得できます。
