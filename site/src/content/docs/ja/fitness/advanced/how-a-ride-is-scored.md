---
title: ゾーン内の時間の数え方
description: intervals.icu にないアクティビティについて、Veloq がスマホで各ゾーンの時間をどう数えるか、そしてなぜ負荷は計算しないのか。
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---
intervals.icu がアクティビティを持っているとき、その負荷、強度、ゾーン内の時間は intervals.icu のもので、Veloq はそのまま表示します。それ以外のすべてのアクティビティ（インポートしたファイル、スマホからの記録、Garmin キーからのアクティビティ）については、Veloq は負荷、強度、ノーマライズドパワー、効率、デカップリングを計算せず、ゼロではなく、数値なしで表示します。Veloq 自身が数えるのは 1 つだけで、各ゾーンで過ごした時間です。このページでは、その計算を説明します。

## 秒

記録機器は、1 秒ごとにも、数秒ごとにも値を記録します。Veloq は各値を次の値までの秒に広げて数えるので、数秒ごとに記録する機器でも、すべてを数えられます。{{fact rideScore.holdSeconds}} 秒より長い空白は機器の停止とみなし、そのどれも移動時間には数えません。

## ゾーン内の時間

パワーの各秒は、最大 {{fact rideScore.zoneSlots}} のゾーンのどれかに入り、心拍の各秒は心拍ゾーンに入ります。境界は、自分で設定していればその値、なければ intervals.icu のスポーツ設定です。パワーゾーンは FTP に対して決まるので、アクティビティがパワーゾーンを数えるのは、その日に FTP が適用されるときだけです。ゾーンも FTP もソースからないアクティビティには、ゾーン内の時間がありません。Veloq が独自のゾーンに切り替えることはありません。

ゾーンとしきい値の出どころは、[しきい値とゾーン](../thresholds-and-zones/)にあります。

## 範囲のノーマライズドパワー

アクティビティのグラフで範囲を選ぶと、Veloq はその範囲のノーマライズドパワーを示します。パワーの {{fact rideScore.rollingSeconds}} 秒の移動平均を取り、各平均を 4 乗し、それらの平均を取って、4 乗根を取ります。ウィンドウより短い範囲には値がありません。これは選んだ範囲の数値で、どの負荷にも入りません。

## 大きなライブラリに追いつく

Veloq は古いアクティビティを、新しいものから {{fact rideScore.pageSize}} 件ずつ数えるので、大きなライブラリが追いつくあいだもスマホは反応よく動きます。
