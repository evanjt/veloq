---
title: 5分でわかるフィットネス
description: フィットネスタブ、その4つのページ、そして「これは誰の数字か」を説明するひとつの考え方。
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---
**{{label navigation.fitness}}** タブは、1つのアクティビティの数字ではなく、あなた自身の数字が集まる場所です。どれだけ鍛えられているか、どれだけ疲れているか、ベスト記録がどう並ぶか、しきい値はいくつか。

{{walk tab-fitness}}

## 4つのページ

横にスワイプするか、上の名前をタップします。

- **{{label fitnessScreen.places.fitness}}** には {{label fitnessScreen.fitnessAndFatigue}} のチャートとウェルネスのトレンドがあります。読み方は [Fitness, fatigue and form](../fitness-fatigue-and-form/) にあります。
- **{{label fitnessScreen.places.calendar}}** は、週のカード、動いた時間で色づけした1年ぶんの日々、そして今年と昨年の比較です。
- **{{label fitnessScreen.places.performance}}** は、パワーまたはペースのカーブです。[Curves and best efforts](../curves-and-best-efforts/) で扱います。
- **{{label fitnessScreen.places.trends}}** は、トレーニングゾーン、推定 FTP、しきい値、有酸素デカップリングです。

範囲ピッカーは1つ(1週間から1年まで)で、フィットネス、パフォーマンス、トレンドの期間をまとめて決めます。フィットネスのページでは、ピッカーが1年の日々のストリップの上にあります。1日が1ブロックで、動いた時間で濃淡がつき、選んだ範囲が背景に色づきます。ストリップを押すかドラッグすると日を選べて、フィットネスとウェルネスのチャートはその日を読みます。**{{label fitnessScreen.clearDay}}** で元に戻ります。カレンダーのページにはピッカーがなく、週のカードに専用の週、月、それより長い期間のピッカーがあります。競技チップ(サイクリング、ランニング、水泳)は、パフォーマンスとトレンドに出ます。選ぶまでは、最近いちばん多くやった競技が使われます。設定の **{{label settings.primarySport}}** で決めることもできます。

下に引っ張ると、同期を依頼できます。

## ひとつの考え方: これは誰の数字か

負荷、フィットネス、疲労、フォームは intervals.icu のものです。Veloq は、intervals.icu が返すとおりに表示するだけで、自分では一切計算しません。

- **intervals.icu だけの場合。** すべての数字が intervals.icu のものです。
- **intervals.icu とほかのソースの場合**(ファイル、Garmin、スマホ自身の記録)。フィットネス、疲労、フォームは intervals.icu の日々のものです。intervals.icu が持っていないアクティビティには負荷がなく、これらにも加わりません。
- **intervals.icu がない場合。** 負荷、フィットネス、疲労、フォームはありません。合計、カレンダー、カーブ、ベスト記録、ウェルネスは引き続き使えます。

詳しい内容と、intervals.icu がないと手に入らないもののごく短い一覧は、[Whose number it is](../whose-number-it-is/) にあります。

## 最初にやっておきたい2つのこと

1. チャートの **{{label fitnessScreen.understandingMetrics}}** ボタンを開いてください。数字が何で、どこから来るのかが書いてあります。
2. しきい値を確認してください。しきい値はソースから来ていて、ゾーンと各ゾーンで過ごした時間もそれに従います。それぞれの出どころは [Thresholds and profile](../thresholds-and-profile/) にあります。

## 詳細

数字の背後にある方法が知りたくなったら、[advanced pages](../#the-detail) に計算が載っています。
