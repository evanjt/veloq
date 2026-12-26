---
title: 制限
description: 記録がしないこと、記録を制限する数値、ライブ画面と保存されたアクティビティが違って見えうる場所。
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---
ここに書いたのは、現時点での記録の境界です。ないものを探さずにすむように書き出してあります。

## しないこと

- **音声は出しません。** 音声コーチングはありません。スクリーンリーダーは、通知、スプリットのバナー、休憩の開始と終了を読み上げますが、Veloq 自身は何も話しません。
- **自動ではラップを切りません。** ラップは、**Lap** ボタンか Android の通知から切ります。1 キロや 1 マイルごとに出るスプリットのバナーはラップではなく、ファイルにも書かれません。
- **セクションはたどれません。** たどれるのは、自分が保存したルートだけです。
- **アプリの外から勝手には始まりません。** アイコンのクイックアクション、クイック設定タイル、ショートカット、ウィジェットのボタンは、スポーツを選んだ状態で Veloq を開き、スタートは自分で押します。そのため、ポケットの中で触れても、何も記録されません。
- **intervals.icu 以外にはアップロードしません。** Garmin、Apple ヘルスケア、Health Connect には何も書き込みません。
- **ホイールセンサーからスピードは取りません。** スピード・ケイデンスセンサーからは、ケイデンスを取ります。ホイールの値は読み取って捨てます。
- **室内のアクティビティには距離を付けません。** ランニングのフットポッドが距離を送ってくる場合は別です。トレーナーのライドには、距離がありません。
- **スマートトレーナーは制御しません。** 心拍間隔や、ロック画面での心拍も記録しません。
- **筋トレのワークアウトに、カスタム種目はありません。** 保存したワークアウトは、スマホでは名前の変更も削除もできません。リンクしたブラウザーで行います。

## 上限となる数値

- {{fact recording.sensorStaleSeconds}} 秒より古いセンサーの値は記録されません。ファイルでは、空白はゼロではなく、値なしとして書かれます。
- ワークアウトファイルのインポートは、繰り返しを展開した再生ステップが {{fact recording.workoutImportMaxSteps}} を超えると拒否されます。
- 失敗したアップロードは、合計 {{fact recording.uploadRetries}} 回試されます。試行の間隔は {{fact recording.uploadBackoffSeconds}} 秒から始まり、失敗のたびに倍になり、{{fact recording.uploadBackoffCapMinutes}} 分で増えなくなります。待機中は、キューが {{fact recording.uploadRestMinutes}} 分ごとにもう一度見ます。そのあとは、アクティビティが、「自分の記録」の **Upload** を待ちます。intervals.icu に拒否されたアクティビティは保管され、その旨が表示されます。
- スマホにあるアクティビティのコピーは、アップロードが確認されると、つまり Veloq がアップロードされたアクティビティを読み戻すと、なくなります。アクティビティは、同期されたアクティビティとしてライブラリに残ります。

## ライブ画面と保存されたアクティビティが違うところ

- ライブタイルの登りは、値を 1 つずつ見て計算します。確認画面、保存された記録、アップロードされるファイルは、エンジンの数値を使います。
- ウォームアップのセットはライブ画面にはありますが、ファイルにも概要にも入りません。
- 筋トレのファイルとアップロードは、アクティビティと同じ規則に従います。
