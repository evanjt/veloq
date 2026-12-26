---
title: その数値は誰のもの
description: どの数値が intervals.icu のもので、どれを Veloq がスマホで計算したか。そして intervals.icu がないと得られないもの。
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

トレーニングの数値は、ソースが確かでなければ当てになりません。そこで Veloq はひとつのルールを守っていて、{{label navigation.fitness}}タブで見るもののほとんどは、これで説明がつきます。

## ルール

負荷、強度、フィットネス、疲労、フォームは、intervals.icu から来るか、空欄になります。Veloq がスマホで計算することはありません。intervals.icu にないアクティビティには負荷がなく、Veloq はゼロではなく、何も表示しません。

{{walk tab-fitness}}

| ライブラリ | 負荷と強度 | フィットネス、疲労、フォーム | ゾーン内の時間 | カーブ |
| --- | --- | --- | --- | --- |
| intervals.icu のみ | intervals.icu の値 | intervals.icu の値 | intervals.icu の値 | intervals.icu の値 |
| intervals.icu と他のソース | intervals.icu にあるアクティビティは intervals.icu の値、それ以外はなし | intervals.icu の値 | intervals.icu にあるアクティビティは intervals.icu の値、それ以外は Veloq の値 | intervals.icu の値に、他のアクティビティのベストを重ねたもの |
| intervals.icu なし | なし | なし | Veloq の値(あなたかソースが設定したゾーンに基づく) | Veloq の値(スマホ上) |

intervals.icu にあるアクティビティについては、常に intervals.icu の数値が優先されます。Veloq が上書きすることはありません。

各ゾーンの時間を Veloq 自身が数えるのは、ソースがゾーンを提供していて、パワーの場合は FTP もある場合だけです。どちらもなければ、そのアクティビティにはゾーン時間が表示されません。

## intervals.icu がないと得られないもの

Veloq は、intervals.icu がやることをすべて計算するわけではありません。ライブラリに intervals.icu がないと、次のものは欠けます。アプリは推測せず、そのまま省きます。

- アクティビティごとの負荷、強度、ノーマライズドパワー、効率、デカップリング
- フィットネス、疲労、フォーム、ランプレート
- 勾配補正ペースのカーブと、ランの勾配補正チャンネル
- W' バランス、TRIMP、ストレイン、心拍回復、天気
- クリティカルパワーと W′ を含む、すべてのパワーモデル
- Apple Health や Health Connect の睡眠スコア(どちらも提供しないため)
- 筋肉痛、疲労、ストレス、気分、やる気

これらがなくても、このタブは使えます。合計、カレンダー、カーブ、ベスト記録、ウェルネスは、そのまま使えます。

## もっと技術的な話

計算の詳細とソースの優先順は、[ゾーン内の時間の数え方](../advanced/how-a-ride-is-scored/)と[どの数値が優先されるか](../../sources/advanced/which-figure-wins/)にあります。
