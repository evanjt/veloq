---
title: フィットネス、疲労、フォーム
description: フィットネス、疲労、フォーム、ランプレートの出どころ、1 つのアクティビティがそれらに何を足すか、フォームの読み方。
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---
フィットネス、疲労、フォームは intervals.icu のものです。intervals.icu が持っている 1 日ごとの負荷から計算し、Veloq は各日を intervals.icu が返したままに表示します。Veloq がスマホでこれらを計算することはないので、intervals.icu にないアクティビティは何も足さず、intervals.icu のないライブラリには、フィットネスも疲労もフォームもまったくありません。

## 2 つの移動平均

フィットネスも疲労も、直近の日に古い日より大きな重みを与える、1 日ごとの負荷の平均です。毎日、平均は、その日の負荷との差の一部だけ、その日の負荷に近づきます。

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

フィットネスは長い日数を使うので、ゆっくり動きます。疲労は短い日数を使うので、素早く動きます。日数は、intervals.icu が各日付に対して持っているもので、{{label thresholds.title}} に表示されます。何もなければ、既定値が使われます。フィットネスは {{fact fitness.defaultDays.fitness}} 日、疲労は {{fact fitness.defaultDays.fatigue}} 日です。日数を Veloq で設定することはできません。

アクティビティのページには、そのアクティビティ 1 つが足したものが出ます。その負荷に上の重みを掛けた値で、その日付のフィットネスと疲労のぶんです。筋トレのセッションは疲労に足されますが、フィットネスには何も足されません。intervals.icu からの負荷がないアクティビティには、足したぶんが表示されません。

**ランプレート**は、過去 1 週間でフィットネスがどれだけ変わったかで、その日について intervals.icu が示すとおりです。

{{walk fitness-chart}}

## フォーム

フォームは、フィットネスから疲労を引いたもので、それぞれ先に丸めるので、1 日の 3 つの数字は必ず足し合わせると合います。パーセントの場合は、その差を、丸めたフィットネスに対する割合で表したものです。フィットネスが丸めてゼロになる日には、パーセントはありません。

| フォーム | ゾーン |
| --- | --- |
| {{fact form.edges.highRisk}} 未満 | {{label formZones.highRisk}} |
| {{fact form.edges.highRisk}} 以上 {{fact form.edges.optimal}} 未満 | {{label formZones.optimal}} |
| {{fact form.edges.optimal}} 以上 {{fact form.edges.greyZone}} 未満 | {{label formZones.greyZone}} |
| {{fact form.edges.greyZone}} 以上 {{fact form.edges.fresh}} 未満 | {{label formZones.fresh}} |
| {{fact form.edges.fresh}} 以上 | {{label formZones.transition}} |

境界は、フォームを数値で読む場合もパーセントで読む場合も同じです。どちらにするかは、{{label settings.display}} 設定の **{{label settings.formDisplay}}** で選びます。**{{label settings.formDisplayAuto}}** は intervals.icu のプロフィールに従い、プロフィールがなければ数値で表示します。

## 誰の負荷か

毎日の元になっている負荷は intervals.icu のものです。intervals.icu にないアクティビティ（ファイル、Garmin のアクティビティ、スマホからの記録）には負荷がなく、グラフはあってもなくても同じです。intervals.icu のないライブラリで何が表示されるかは、[誰の数字か](../../whose-number-it-is/)にまとめています。

2 つのソースが同じ日を報告したとき、その日にどちらが表示されるかは、[どの数値が採用されるか](../../../sources/advanced/which-figure-wins/)にあります。
