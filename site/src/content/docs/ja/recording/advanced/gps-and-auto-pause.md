---
title: GPS とオートポーズ
description: スマホにどのくらいの頻度で位置を求めるか、どの位置を残すか、停止がいつ一時停止になるか。
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---
GPS のアクティビティは、測位の並びです。1 つ 1 つが、時刻と、たいていは精度を持つ位置です。このページでは、Veloq が測位をどのくらいの頻度で求め、どれを残し、停止がいつ一時停止になるかを説明します。

ほとんどの設定は **{{label recording.settings}}** の **{{label recording.settingsGps}}** と **{{label recording.settingsAutoPause}}** のグループにあります。精度フィルター、自動一時停止の遅れ、速度のしきい値は、ページの最後の 1 行の **{{label recording.fineTuning}}** の奥にあり、どれか 1 つを変えるまでは **{{label recording.fineTuningDefault}}** と表示されます。

## スマホにどのくらいの頻度で求めるか

**{{label recording.gpsMode}}** は、3 つのプリセットから選びます。それぞれが、スマホの位置情報サービスが目指す精度と、測位の間隔を決めています。

| プリセット | スマホに求める精度 | 測位の間隔 |
|---|---|---|
| {{label recording.gpsModes.high}}（既定） | プラットフォームがナビゲーション向けに出せる最高のもの | {{fact recording.gpsIntervals.high}} 秒 |
| {{label recording.gpsModes.balanced}} | 高 | {{fact recording.gpsIntervals.balanced}} 秒 |
| {{label recording.gpsModes.batterySaver}} | 中 | {{fact recording.gpsIntervals.batterySaver}} 秒 |

どれも距離ではフィルターしないので、動いていなくても、スマホは間隔ごとに測位を渡します。オートポーズも信号の監視も、その測位を必要とします。距離のフィルターがあると、止まっているあいだは何も届かなくなってしまうからです。

## どの測位を残すか

次のような測位は捨てられます。

- **ゆるすぎるもの。** **{{label recording.accuracyFilter}}** より精度が低いもの。変更するまでは {{fact recording.accuracyDefaultMetres}} m です。{{fact recording.accuracyBoundsMetres.min}} から {{fact recording.accuracyBoundsMetres.max}} m まで、5 m 刻み（ヤード・ポンド法なら 15 ft 刻み）で設定できます。<!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> 精度の数値を持たない測位は、ゆるいと言える材料がないので残します。{{fact recording.gpsGoodMetres}} m より良い測位は、信号インジケーターで良い測位として数えられます。
- **アクティビティの開始より前の日付のもの。** スマホが以前や別の場所から覚えていた位置です。
- **最後に残した測位より新しくないもの。** アプリが画面から離れる頃には、フォアグラウンドの監視もバックグラウンドのタスクも届けることがあり、使うのは新しいほうだけです。
- **遠すぎて本当とは思えないもの。** 次のセクションを見てください。

### ジャンプガード

2 つの測位のあいだの移動が、上限の速さを超える場合は、GPS のノイズです。壁に跳ね返った位置や、最初の測位が別の通りに吸い付いたものなので、拒否されます。上限は、スポーツに従います。

| スポーツの系統 | 上限 |
|---|---|
| サイクリング、およびランニングでもウォーキングでもないスポーツ | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| ランニング | {{fact recording.teleportMetresPerSecond.running}} m/s |
| ウォーキング | {{fact recording.teleportMetresPerSecond.walking}} m/s |

拒否された測位が {{fact recording.reanchorFixes}} 回続けて互いに一致したら、最初の位置のほうが間違っていたことになります。その場合、トラックは新しい場所から続き、ほかの空白と同じように、ジャンプをまたぐ距離は加えません。

### 距離、スピード、登り

距離は、残した測位のあいだの直線のステップの合計です。画面のスピードは、そのステップを、かかった時間で割ったものです。ライブタイルの登りは、3 つの標高の値の平均で、上りや下りは、最後に数えた高さから {{fact recording.elevationGainMetres}} m を超えて初めて数えられます。確認画面、保存された記録、アップロードされるファイルは、登りにエンジン自身の数値を使うので、ライブタイルは、完成したライドと少し違って見えることがあります。

## 信号が途切れたとき

Veloq は、測位の空白を監視します。

- **開始してから一度も測位がないアクティビティ**では、{{fact recording.gpsWarningSeconds}} 秒後にバナーが出て、{{fact recording.gpsAlertSeconds}} 秒後にはそのバナーにボタンが付きます。**{{label recording.gpsAlertStop}}** と、原因に向かうアクションが 1 つです。スマホの設定を開く、位置情報をオンにする、正確な位置情報を許可する、のどれかです。原因が分かっていれば、それを示します。スマホの位置情報がオフ、または大まかな位置情報しか許可されていない、のどちらかです。バナーは記録画面の上部に出て、画面を覆うことはないので、アクティビティは見えたままで、**{{label recording.controls.pause}}** にも手が届きます。閉じれば GPS なしで続けられます。許可が大まかなものの場合は、そのバナーが最初に出て、あとで繰り返されることはありません。
- **アクティビティの途中で失われた信号**では、測位のないまま {{fact recording.gpsWarningSeconds}} 秒でバナーが出て、アラートは出ません。測位が戻ると、バナーは消えます。

位置情報の権限が拒否されると、アクティビティは一時停止します。大まかな許可では、トラックを描くには粗すぎるので、すべての測位が捨てられます。Android は、アプリの中から位置情報をオンにしたり、許可を引き上げたりできます。iOS は、自分の設定を開くことしかできません。

## オートポーズ

オートポーズは、既定でオンで、GPS のアクティビティでだけ動きます。動いていないときにクロックを止め、動き出すと再開します。

{{diagram auto-pause-decides}}

### 何が停止とみなされるか

停止のスピードは、スポーツの系統によって変わります。**{{label recording.fineTuning}}** を開き、**{{label recording.settingsAutoPauseThreshold}}** で、{{fact recording.autoPauseSpeedBoundsKmh.min}} から {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h の範囲で変更できます。

| スポーツの系統 | 停止のスピード |
|---|---|
| サイクリング | {{fact recording.autoPauseKmh.cycling}} km/h 未満 |
| ランニング | {{fact recording.autoPauseKmh.running}} km/h 未満 |
| ウォーキングとそのほかのすべてのスポーツ | {{fact recording.autoPauseKmh.walking}} km/h 未満 |

サイクリングでもランニングでもないスポーツには、最も低い数値が使われます。停止のスピードを高くしすぎると、本当の動きまで平均から削ってしまい、低くしすぎると、ドリフトしか残りません。

### どのくらいの時間で、どう再開するか

- スピードが、**{{label recording.autoPauseDelay}}** のあいだ、停止のスピードを下回り続ける必要があります。既定は {{fact recording.autoPauseWaitSeconds}} 秒で、{{fact recording.autoPauseWaitBoundsSeconds.min}} から {{fact recording.autoPauseWaitBoundsSeconds.max}} 秒の範囲で設定できます。
- 最初に動くまでは、作動しません。スタートでまだクリートをはめているライダーは、一時停止されません。
- 一時停止は、Veloq が気づいた時点ではなく、あなたが止まった時点にさかのぼって記録されるので、待っていた時間は移動時間に数えられません。
- 停止のスピードの {{fact recording.autoPauseResumeFactor}} 倍に達すると、再開します。2 つの値のあいだに差があるのは、しきい値のまわりのスピードのノイズで、一時停止と再開が何度も繰り返されないようにするためです。
- 自分で行った一時停止が、勝手に再開されることはありません。オートポーズが行った一時停止だけが、走り出すと終わります。
- オートポーズが一時停止しているときにオフにすると、その一時停止はあなた自身のものになり、**{{label recording.controls.resume}}** を押すと終わります。
