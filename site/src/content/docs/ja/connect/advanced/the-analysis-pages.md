---
title: 分析ページ
description: ボリューム、カーブ、ゾーン、期間、エクスプロアがコンピューターで何を計算するか、そして各数値の裏にある制限とルール。
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---
分析ページは、サイドバーの **{{label connectPage.nav.analysis}}** グループにあります。スマホと同じライブラリを読み、広い画面に向いた選択肢を加えます。任意の期間、複数のスポーツの同時表示、そして選んだ内容はすべてページのアドレスに保存されるので、ブックマークやコピーしたリンクで同じグラフがもう一度開きます。

{{walk connect-fitness}}

## ボリューム

**{{label connectPage.volume.bucketLabel}}** は週、月、年のどれかです。**{{label connectPage.volume.measureLabel}}** は、時間、距離、獲得標高、負荷、アクティビティの件数のどれかです。**{{label connectPage.volume.viewLabel}}** は、各区間の合計か、年を通して積み上がる **{{label connectPage.volume.view.cumulative}}** です。負荷が記録されていないアクティビティは別に数えるので、負荷の合計がそれらをゼロとして読んだ値になることはありません。

## カーブ

カーブは、各継続時間でのあなたの最高の数値を、1 度に 1 つのスポーツについて描いたものです。ロードバイクはパワー、ランニングとスイムはペース、ロードバイクとランニングは心拍数です。ランニングのペースカーブは **{{label connectPage.curves.gap}}** にもできます。

1 つのグラフには最大 {{fact link.curveWindows}} 個のウィンドウ（それぞれが 1 つの期間）を載せられるので、今年を去年の {{label connectPage.curves.lastYearSameDates}} に重ねられます。努力のないウィンドウは、平らな線を引かずにそう表示します。

## ゾーン

**{{label connectPage.zones.kind}}** はパワーか心拍数です。パワーゾーンが設定されるのはロードバイクだけで、ほかのスポーツは心拍数で見ます。各ゾーンの時間は週か月でまとめ、時間か割合で表示します。ゾーンは設定にあるものなので、しきい値を変えると、このページの数え方も変わります。ゾーンの出どころは[しきい値とゾーン](../../../fitness/advanced/thresholds-and-zones/)で説明しています。

## 期間

2 つの期間、**{{label connectPage.periods.a}}** と **{{label connectPage.periods.b}}** を並べ、各数値の合計とその間の変化を示します。**{{label connectPage.periods.swap}}** は 2 つを入れ替えます。

ゾーン内時間とカーブのパネルは、その上で選んだスポーツ 1 つを読み、それはアドレスに保存されます。ページは、2 つの期間を通して時間がいちばん長いスポーツから始まります。ロードバイクはパワーで、ランニングとスイムは、ゾーンは心拍数、カーブはペースで見ます。

印が付くのは、変化がその数値ごとの不感帯を超えたときだけです。フィットネスと疲労は 1 ポイントを超えて動く必要があり、フォームはその 2 倍です。フォームは 2 つの差だからです。割合は、変化を前の合計で割って整数に丸めたもので、前の合計がゼロなら付きません。

疲労、フォーム、獲得標高、負荷には良し悪しを付けません。高いことが良いとも悪いとも言えないからです。フィットネスと、1 週間の時間、アクティビティ数、距離には付けます。

どちらかの期間がスマホにすべては入っていないとき、ページは **{{label connectPage.periods.partial}}** と伝えます。スマホにあるぶんの合計は、その期間の合計ではないので、それと比べた変化は、あなたが実際にはしていない変化になってしまいます。

## エクスプロア

**{{label connectPage.explore.xAxis}}** と **{{label connectPage.explore.yAxis}}** には、13 の数値のどれかを選べます。横軸は **{{label connectPage.explore.figure.date}}** にもでき、その場合は数値を時間の流れに沿って描きます。読み取るのは、その期間の最新 {{fact link.exploreMostActivities}} 件のアクティビティなので、大きなライブラリで広い期間を選ぶと、最近のものが描かれます。

線は最小二乗法による直線 `y = a + bx` です。そばに出る散らばりは、点が線からどれだけ離れているかで、差の二乗の合計を、点の数から 2 を引いた数で割った平方根です。1 組の点を通る線はそれにぴったり合うので、散らばりはゼロです。点が 1 つだけのとき、またはすべての点の横の値が同じときは、線を引きません。

数値のうち 3 つは intervals.icu のもので、Veloq は計算しません。**{{label connectPage.explore.figure.normalisedPower}}**、**{{label connectPage.explore.figure.efficiencyFactor}}**、**{{label connectPage.explore.figure.decoupling}}** です。intervals.icu にないアクティビティは、3 つとも、ゼロではなく空欄になります。
