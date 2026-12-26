---
title: 5分でわかるフィットネス
description: フィットネスタブ、その4つのページ、そして「これは誰の数字か」を説明するひとつの考え方。
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

**{{label navigation.fitness}}** タブは、1つのアクティビティの数字ではなく、あなた自身の数字が集まる場所です。どれだけ鍛えられているか、どれだけ疲れているか、ベスト記録がどう並ぶか、しきい値はいくつか。

{{walk tab-fitness}}

## 4つのページ

横にスワイプするか、上の名前をタップします。

- **{{label fitnessScreen.places.fitness}}** には {{label fitnessScreen.fitnessAndFatigue}} のチャートとウェルネスのトレンドがあります。読み方は [Fitness, fatigue and form](../fitness-fatigue-and-form/) にあります。
- **{{label fitnessScreen.places.calendar}}** は、1週間のあなた自身のプラン、週のカード、そして動いた時間で色づけした1年ぶんの日々です。プランについては [The Plan screen](../the-plan-screen/) で扱います。
- **{{label fitnessScreen.places.performance}}** は、パワーまたはペースのカーブです。[Curves and best efforts](../curves-and-best-efforts/) で扱います。
- **{{label fitnessScreen.places.trends}}** は、これまでやってきたことです。範囲の **{{label fitnessScreen.volume}}**、トレーニングゾーン、今年と昨年の比較があります。

intervals.icu もウェルネスのソースもないときは、見せるフィットネスがないので、タブは **{{label fitnessScreen.places.calendar}}** で開きます。ここにはあなた自身の合計があります。

範囲ピッカーは1つ(1週間から1年まで)で、フィットネス、パフォーマンス、トレンドの期間をまとめて決めます。フィットネスのページでは、ピッカーが1年の日々のストリップの上にあります。1日が1ブロックで、動いた時間で濃淡がつき、選んだ範囲が背景に色づきます。ストリップを押すかドラッグすると日を選べて、フィットネスとウェルネスのチャートはその日を読みます。**{{label fitnessScreen.clearDay}}** で元に戻ります。カレンダーのページには同じピッカーとストリップが固定されていて、どちらのページで選んだ日も両方に表示されます。週のカードには専用の週、月、それより長い期間のピッカーがあります。パフォーマンスには 3 つの競技アイコン(サイクリング、ランニング、水泳)の列があり、選んだ 1 つの名前が出ます。選ぶまでは、3 つのうち最近いちばん多くやった競技が使われます。設定の **{{label settings.primarySport}}** で決めることもできます。トレンドには、やったことのあるすべての競技のアイコンがあります。好きなだけタップでき、1 つも選ばなければ全部を数えます。そこでサイクリング、ランニング、水泳を選ぶと、パフォーマンスも同じカーブに移ります。ジムのセッションのようにカーブのない競技は、パフォーマンスをそのままにします。

**{{label fitnessScreen.volume}}** のカードは、1 週間か 1 か月なら 1 日 1 本、それより長ければ月曜から日曜までの 1 週間 1 本の棒を描きます。棒は競技ごとの色で積み上がるので、ライドとランを続けた週は両方が見えます。上の列で競技を選ぶと、その棒だけが残り、目盛りも描き直されます。棒の上の 2 つの数字は、1 日または 1 週間あたりの平均と、範囲の合計です。平均に数えるのは終わった棒だけなので、まだ進行中の棒は輪郭だけで描かれ、平均から外れます。棒をタップするかドラッグすると、その日付と数字が同じ 2 か所に出ます。**{{label stats.hours}}**、**{{label activity.distance}}**、**{{label metrics.load}}** はページ全体で 1 つの選択で、年の比較もそれに従います。ストレングスには距離がないので、その組み合わせは、そう書いた空のプロットになります。

## あなたの週のプラン

**{{label fitnessScreen.places.calendar}}** のページには **{{label weekPlan.title}}** カードがあり、並べ替えるまでは週のカードの下にあります。これは1週間のためにあなたが書くプランで、8行からなります。月曜から日曜まで、そして **{{label weekPlan.anyDay}}** です。各行は高さが1行ぶんで、空でも埋まっていても同じなので、データが届いてもカードの高さは変わりません。ここにはプランだけがあります。やったことは、下の週のカードとフィットネスのページにあります。先の計画、さかのぼること、やったことの割り当ては [planning your training](../planning/) にあります。

{{walk fitness-calendar}}

- エントリーのある行をタップすると、その日が開きます。
- 空の行をタップすると、その日にエントリーを追加できます。
- 上の矢印で別の週に移ります。
- 下にある **{{label plan.open}}** は、カードが表示している週で [Plan screen](../the-plan-screen/) を開き、計画したことと実際にやったことを並べて見せます。

プランはスマートフォンとそのバックアップに保存されます。intervals.icu のアカウントがなくても使えますし、ファイル、Garmin、ヘルスのソースだけの Veloq ライブラリでも同じように持てます。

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
