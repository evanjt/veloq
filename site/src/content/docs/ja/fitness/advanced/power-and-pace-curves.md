---
title: パワーカーブとペースカーブ
description: パワーカーブとペースカーブをスマホでどう計算するか、そして intervals.icu だけが提供するもの。
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---
パワーカーブが答えるのは 1 つの問いです。それぞれの時間の長さで、いちばん大きなパワーをどれだけ保てたか。ペースカーブは、ランニングとスイミングについて同じことに答えます。それぞれの距離を、いちばん速くどれだけで進んだか。

intervals.icu がカーブを提供しているときは、Veloq は intervals.icu のカーブを、そのパワーモデルとともに描きます。提供されないアクティビティについては、Veloq がスマホでカーブを計算し、グラフにそう表示します。

## カーブ

Veloq は、すべてのアクティビティについて、最短のバーストから 2 時間までの {{fact curves.durations.length}} の時間の長さと、{{fact curves.distances.length}} の距離それぞれでのベストを保存します。ライブラリのカーブは、ウィンドウ内のすべてのアクティビティのベストを取ったものです。ウィンドウは、直近 7、30、42、90、180、365 日と全期間です。

Veloq は、1 つのアクティビティについて最大 {{fact curves.maxRideHours}} 時間までしか読みません。それを超えるものは、記録をつけっぱなしにしたものだからです。パワーの値が欠けているところは 0 ワットとして数えます。値は、次の値までの秒を表し、アクティビティの時計が通常残す間隔をまたぎます。中央のステップ、または繰り返される最長 10 秒までのステップなので、変化したときだけ書き込む、1 秒から 8 秒おきの時計でも、途切れなく読み取られます。それより長い間隔、または記録機器の 1 回の停止は、ドロップアウトとして扱います。パワーでは 0 ワットとして数え、心拍ではその連続を終わらせます。ペースでは、人が動ける速さを超えるステップ（ランニングで 12.5 m/s、ウォーキングで 8 m/s、スイミングで 4 m/s）は GPS の誤測位とみなし、ジャンプぶんを加算せず、そこで努力を区切ります。<!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## モデル

Veloq は独自のモデルを当てはめません。intervals.icu がカーブを提供しているときは、そのモデル（クリティカルパワー、W′ など、ランニングのクリティカルスピードと D′）を、送られたままに表示します。スマホで計算したカーブはベストだけを表示し、モデルは出しません。intervals.icu を外したあとにベストが動いた、提供されたカーブも同じで、モデルがもうそのベストを表していないからです。

## 推定 FTP

推定 FTP は、スマホでは計算しません。その日の数値は、intervals.icu が提供したもの、またはなしで、推定値があなたの FTP として扱われることはありません。しきい値ペースも同じで、値は intervals.icu が提供したものだけです。

これらの数値を自分で当てはめていた以前のバージョンは、ライブラリに一部を残していました。次にライブラリの数値が更新されたとき、Veloq は自分で当てはめたクリティカルスピードを消します。具体的には、intervals.icu が提供しないランやスイムのある日のしきい値ペースの値を消し、そのほかの値はすべて残します。

## FTP の線

パワーカーブの破線の FTP の線には、「FTP setting」とラベルが付いています。{{label thresholds.title}} が表示するサイクリングの FTP（intervals.icu のスポーツ設定、またはアクティビティのファイルから）を読み、推定値は使いません。{{label thresholds.title}} で入力した数値が線を動かすのは、Veloq がそのアクティビティを採点した場所だけです。intervals.icu が FTP を提供している場所では、動きません。

## intervals.icu のものにとどまるもの

カーブや数値の一部は、intervals.icu のものでしかありません。グレード補正ペースのカーブ、W′ バランス、TRIMP とストレイン、心拍の回復、追加のパワーモデルです。intervals.icu のないライブラリには、表示されません。
