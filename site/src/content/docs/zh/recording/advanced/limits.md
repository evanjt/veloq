---
title: 限制
description: 录制不做什么，哪些数字设有上限，以及实时屏幕和保存的活动可能不同的地方。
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

这里写的是录制目前的边界，免得你去找一个并不存在的功能。

## 它不做什么

- **它不会说话。** 没有语音指导。屏幕阅读器会读出通知、分段横幅，以及一次休息的开始和结束，Veloq 自己不发出任何声音。
- **它不会自动记圈。** 圈来自 **Lap** 按钮或 Android 通知。每公里或每英里出现的分段横幅不是圈，也不会写进文件。
- **它不能跟随路段。** 只能跟随你自己保存的路线。
- **它不会从应用外部自动开始。** 图标的快捷操作、快速设置磁贴、快捷指令和小组件按钮，都只是打开 Veloq 并选好运动，你仍然要自己按 Start。所以口袋里误触一下，不会录下任何东西。
- **它只上传到 intervals.icu。** 不会写入 Garmin、Apple Health 或 Health Connect。
- **它不从轮速传感器取速度。** 速度和踏频传感器只提供踏频，它的轮速读数会被读取后丢弃。
- **室内活动没有距离**，除非有跑步脚部传感器（foot pod）发来距离。骑行台骑行没有距离。
- **它不控制智能骑行台**，也不记录心跳间期，也不在锁屏上显示心率。
- **力量训练里没有自定义动作**，保存的训练也不能在手机上重命名或删除。这些要在已链接的浏览器上做。

## 设有上限的数字

- 早于 {{fact recording.sensorStaleSeconds}} 秒的传感器读数不会被记录。文件里的空档写成没有读数，绝不写成零。
- 导入训练文件时，一旦把重复展开写出来后超过 {{fact recording.workoutImportMaxSteps}} 个播放步骤，就会被拒绝。
- 上传失败后，一共会尝试 {{fact recording.uploadRetries}} 次。两次尝试之间的等待从 {{fact recording.uploadBackoffSeconds}} 秒开始，每失败一次翻一倍，增长到 {{fact recording.uploadBackoffCapMinutes}} 分钟为止。空闲时，队列每 {{fact recording.uploadRestMinutes}} 分钟再看一次。之后这个活动就等着你在 My recordings 里点 **Upload**。被 intervals.icu 拒绝的活动会保留，并且会说明这一点。
- 活动在手机上的副本，会在上传得到确认、Veloq 把上传后的活动读回来之后删除。这个活动作为已同步的活动留在资料库里。

## 实时屏幕和保存的活动可能不同的地方

- 实时磁贴上的爬升是一个读数一个读数地算的。回顾界面、保存的录制和上传的文件用的是引擎的数字。
- 热身组会出现在实时屏幕上，但不在文件或总结里。
- 力量训练的文件和上传，遵循与普通活动相同的规则。
