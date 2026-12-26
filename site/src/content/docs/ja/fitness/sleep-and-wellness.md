---
title: 睡眠とウェルネス
description: HRV、安静時心拍数、睡眠、体重、歩数、Garmin の数値がどこから来るか、トレンド線のなめらかさの仕組み、ソースの選び方。
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

フィットネスグラフの下に、体の調子を見るカードがあります。**{{label metrics.hrv}}**、**{{label wellness.restingHR}}**、**{{label wellness.sleep}}**、**{{label wellness.sleepScore}}**、**{{label wellness.weight}}** が並びます。

{{walk fitness-wellness}}

ウェルネスデータを Veloq に渡すソースがなければ、このカードは表示されません。範囲を選ぶと、各行にその範囲の最小値、最大値、平均値が出ます。ドラッグすると、その日の値を読めます。

## 数値の出どころ

ウェルネスを提供できるのは 4 つです。intervals.icu、Garmin 連携、Android の Health Connect、iPhone と iPad の Apple Health です。Veloq は日ごとに、その数値を持っている**順番で最初のソース**から、数値を取ります。同じ日に、HRV は Garmin から、体重は intervals.icu から来ることもあります。体重は、4 つのソースの後に、取り込んだアクティビティファイルも読みます。

初期の順番は、intervals.icu、Garmin、Health Connect、Apple Health です。コネクターが 2 つ以上オンになっていると、アカウント画面に **{{label sources.wellnessOrder.title}}** が現れます。コネクターを上下に動かすか、**{{label sources.wellnessOrder.useFrom}}** で 1 つのコネクターだけに絞れます。

それぞれが提供できるもの:

- **Garmin**(Garmin のキーが必要): 安静時心拍数、昨夜の平均としての HRV、睡眠、睡眠スコア、体重、体脂肪、VO2max、歩数。Body Battery、Garmin 独自のストレス、呼吸、パルスオキシメーターは Garmin だけが提供します。
- **Health Connect**(Android): 安静時心拍数、HRV、睡眠、体重。
- **Apple Health**(iPhone と iPad): 安静時心拍数、HRV、睡眠、体重、歩数。
- **intervals.icu** は、筋肉痛、疲労、ストレス、気分、やる気の唯一のソースです。

## 歩数と Garmin の数値

5 つの指標の下に、日々のデータにある次の項目が、1 項目 1 行で追加されます。**{{label wellness.steps}}**、**{{label wellness.vo2max}}**、**{{label wellness.bodyFat}}**、**{{label wellness.bodyBattery}}**、**{{label wellness.garminStress}}**、**{{label wellness.respiration}}**、**{{label wellness.pulseOx}}**。範囲内に数値がない行は表示されません。ある日までドラッグすると、その日の歩数と VO2max がどこから来たかがカードに出て、Garmin の数値がどれかも分かります。

**{{label wellness.garminStress}}** は、ウォッチが測った値です。intervals.icu に自分で記録するストレススコアとは別のもので、同じ行に並ぶことはありません。アクティビティカレンダーで日を選んだときにも、同じ数値が表示されます。

## HRV は 1 種類ではありません

Garmin、Apple Health などは、それぞれ違う方法で HRV を測ります。Veloq はそれぞれにラベルを付けます(「HRV, overnight average」「HRV by SDNN」)。途中でソースの測定方法が変わっても、すべての値は描かれますが、方法が変わるところで線が切れ、なめらか化が切れ目をまたぐことはありません。行の横にある範囲と平均は、表示中の日の方法の分だけを対象にしています。

## なめらか化

毎日の測定値にはばらつきがあります。なめらか化のチップをタップすると、**{{label wellness.smoothingNone}}**、3 日から 28 日までの窓、**{{label wellness.smoothingAuto}}** から選べます。Auto は 1 週間なら、なめらか化をせず、範囲が広がるほど窓も広がります。線はなめらかになりますが、ある日までドラッグすると、読めるのはその日自身の値です。

## サマリーの矢印

サマリーカードとウィジェットでは、矢印が今日の値を、1 日前で一番近い測定値(体重は 1 週間前)と比べます。比べる過去の値が必要です。意味のない小さな変化は無視されます。HRV で 2 ms、安静時心拍数で 1 bpm、体重で 0.3 kg が目安です。体重、疲労、フォームは、良くなった、悪くなったとは表示されません。
