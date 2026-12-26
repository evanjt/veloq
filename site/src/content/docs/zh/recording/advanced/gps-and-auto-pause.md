---
title: GPS 与自动暂停
description: 多久向手机要一次位置，Veloq 保留哪些定位点，信号丢失时它怎么做，以及活动什么时候会自己暂停。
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

GPS 活动就是一串定位点，每个点有位置、时间，通常还有精度。这一页讲 Veloq 多久向手机要一个点，留下哪些点，以及什么时候停下来会变成暂停。

大部分设置在 **{{label recording.settings}}** 里，分在 **{{label recording.settingsGps}}** 和 **{{label recording.settingsAutoPause}}** 两组。精度过滤、自动暂停延迟和速度阈值都收在页面底部的一行 **{{label recording.fineTuning}}** 后面，你改动其中任何一项之前，它显示的是 **{{label recording.fineTuningDefault}}**。

## 多久向手机要一次位置

**{{label recording.gpsMode}}** 有三个预设。每个预设指定手机定位服务要达到的精度，以及两次定位之间等多久。

| 预设 | 向手机要求的精度 | 两次定位的间隔 |
|---|---|---|
| {{label recording.gpsModes.high}}（默认） | 平台为导航提供的最佳精度 | {{fact recording.gpsIntervals.high}} 秒 |
| {{label recording.gpsModes.balanced}} | 高 | {{fact recording.gpsIntervals.balanced}} 秒 |
| {{label recording.gpsModes.batterySaver}} | 平衡 | {{fact recording.gpsIntervals.batterySaver}} 秒 |

三个预设都不按距离过滤，所以不管你有没有移动，手机每隔一个间隔都会给出一个定位点。自动暂停和信号监测都要靠这些点，如果按距离过滤，你站着不动时就一个点也收不到了。

## 哪些定位点会保留

遇到下面几种情况，定位点会被丢掉：

- **太松。** 比 **{{label recording.accuracyFilter}}** 更不精确，这个值在你改动之前是 {{fact recording.accuracyDefaultMetres}} 米。你可以在 {{fact recording.accuracyBoundsMetres.min}} 到 {{fact recording.accuracyBoundsMetres.max}} 米之间设置，步长 5 米，用英制单位则是 15 英尺。 <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> 没有精度数值的点会保留，因为没有任何依据说它不准。比 {{fact recording.gpsGoodMetres}} 米更好的点，在信号指示器上算作良好。
- **时间早于活动开始。** 这是手机记着的更早之前或别处的位置。
- **不比上一个保留的点更新。** 应用离开屏幕前后，前台监听和后台任务可能都会送来定位点，只用较新的那个。
- **远得不真实。** 见下一节。

### 跳点防护

两个定位点之间的跳动如果意味着超过了上限速度，那就是 GPS 噪声，比如在墙上反弹，或者第一个点吸附到了错的街道，Veloq 会拒绝它。上限随运动项目而定。

| 运动类别 | 上限 |
|---|---|
| 骑行，以及任何不是跑步或步行的运动 | {{fact recording.teleportMetresPerSecond.cycling}} 米/秒 |
| 跑步 | {{fact recording.teleportMetresPerSecond.running}} 米/秒 |
| 步行 | {{fact recording.teleportMetresPerSecond.walking}} 米/秒 |

如果连续 {{fact recording.reanchorFixes}} 个被拒绝的点彼此吻合，说明最初那个位置才是错的。轨迹会从新的位置继续，并且跳过的那一段不计距离，和其他任何中断一样。

### 距离、速度和爬升

距离是保留下来的定位点之间直线步长的总和。屏幕上的速度是这一步长除以它所用的时间。实时磁贴上的爬升取三次海拔读数的平均值，从上一个计入的高度起，升或降超过 {{fact recording.elevationGainMetres}} 米才计数。回顾界面、保存的录制和上传的文件改用引擎自己的爬升数字，所以实时磁贴的读数可能和最后完成的骑行略有差别。

## 信号丢失时

Veloq 会留意定位点之间的空档。

- **活动开始后一直没有定位点**，{{fact recording.gpsWarningSeconds}} 秒后显示横幅，{{fact recording.gpsAlertSeconds}} 秒后横幅上会出现按钮：**{{label recording.gpsAlertStop}}**，还有一个针对原因的操作：打开手机设置、打开定位，或者允许精确位置。如果能判断出原因，横幅会说出来：手机上定位被关了，或者只授予了大致位置。横幅在录制界面顶部，从不遮住界面，所以活动一直看得见，**{{label recording.controls.pause}}** 也随手可按。关掉它就能不带 GPS 继续。授权为大致位置时，开始时就会显示那个横幅，之后不再重复。
- **活动进行中途丢失信号**，{{fact recording.gpsWarningSeconds}} 秒没有定位点后显示横幅，不弹提醒。定位点恢复后横幅消失。

位置权限被拒绝时，活动会暂停。授权为大致位置时，每个点都会被丢掉，因为大致位置太粗，画不出轨迹。Android 可以在应用内打开定位或升级授权。iOS 只能打开它自己的“设置”。

## 自动暂停

自动暂停默认开启，只对 GPS 活动有效。你不动的时候它会停表，你动起来它会重新开始计时。

{{diagram auto-pause-decides}}

### 什么算停下

停止速度取决于运动类别。打开 **{{label recording.fineTuning}}**，在 **{{label recording.settingsAutoPauseThreshold}}** 下修改，范围是 {{fact recording.autoPauseSpeedBoundsKmh.min}} 到 {{fact recording.autoPauseSpeedBoundsKmh.max}} 公里/小时。

| 运动类别 | 停止速度 |
|---|---|
| 骑行 | 低于 {{fact recording.autoPauseKmh.cycling}} 公里/小时 |
| 跑步 | 低于 {{fact recording.autoPauseKmh.running}} 公里/小时 |
| 步行和其他所有运动 | 低于 {{fact recording.autoPauseKmh.walking}} 公里/小时 |

不是骑行或跑步的运动，采用最低的那个数值。停止速度设得太高，会把真正的移动从平均值里剔掉。设得太低，又只会留下漂移。

### 等多久，怎么恢复

- 速度必须在停止速度以下持续 **{{label recording.autoPauseDelay}}**，默认 {{fact recording.autoPauseWaitSeconds}} 秒，你可以在 {{fact recording.autoPauseWaitBoundsSeconds.min}} 到 {{fact recording.autoPauseWaitBoundsSeconds.max}} 秒之间设置。
- 它不会在你第一次移动之前触发。起步时还在扣踏的骑手不会被暂停。
- 暂停会追溯到你停下的那一刻，而不是 Veloq 察觉的时候，所以等待的时间不会算进移动时间。
- 速度达到停止速度的 {{fact recording.autoPauseResumeFactor}} 倍时恢复。两个数值之间留出差距，是为了让阈值附近的速度噪声不会让活动一次又一次地暂停、恢复。
- 你自己手动暂停的，不会替你恢复。只有自动暂停造成的暂停，才会在你出发时结束。
- 如果在自动暂停把你暂停期间关闭了自动暂停，这次暂停就变成你自己的暂停，要等你按下 **{{label recording.controls.resume}}** 才会结束。
