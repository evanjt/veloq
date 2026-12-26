---
title: 设置界面，逐行说明
description: 每项设置在设置标签页的哪里，哪些行只在有时才出现，以及显示、地图和存储里的各个选项是什么。
sidebar:
  order: 3
translatedFrom: 9970d967eac7cc61a8a2d96e681d1d9ac66fa035
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

这是设置标签页实际的构成，一组一组地说。标着“有时”的行，在它需要的东西出现之前是隐藏的。

## 标签页，从上到下

最上面是 **{{label settings.account}}** 一行，打开你的账号。手机没有网络时，它上面会显示一行离线提示，录制需要权限时会显示一张关于录制权限的卡片。已连接设备的图标在标签页右上角。

| 组 | 行 |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}、{{label settings.maps}}、{{label settings.summaryCard}}，以及 **{{label layout.editScreens}}**，这一行列出每个你能排列的界面 |
| {{label settings.groupCollects}} | {{label settings.activityHistory}}（有时）、{{label thresholds.title}}、{{label recording.settings}}、{{label sensors.title}}、{{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}、{{label backup.title}}、{{label remoteLink.title}}、{{label importCollection.title}}、{{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}、{{label support.forum}}，以及提供时的 {{label support.tipTitle}} 和一个订阅 intervals.icu 的链接 |
| {{label settings.groupAbout}} | {{label settings.appTour}}、{{label settings.releaseNotes}}、{{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}、{{label support.shareCrashLog}}、{{label support.viewCrashLog}}，解锁调试模式后还有 {{label settings.debugMode}} 开关，打开它之后是开发者仪表盘 |

这些组下面是版本行。点它 {{fact debug.unlockTaps}} 下，每一下都在上一下之后 {{fact debug.unlockSeconds}} 秒内，就会解锁 **{{label settings.debugMode}}** 开关。打开调试模式会在活动、路段和路线页面上加开发者仪表盘和诊断信息。

备份因为恢复密钥而暂停时，**备份与恢复**这一行会显示一条说明，而不是日期，只有自动备份开着时才显示上次备份的日期。

## {{label settings.display}}

**{{label settings.appearance}}** 是跟随系统、浅色或深色。**{{label settings.units}}** 是自动、公制或英制，自动在连着 intervals.icu 时用你在 intervals.icu 的偏好，否则用手机的地区设置。**{{label settings.formDisplay}}** 是自动、绝对值或百分比。**{{label settings.primarySport}}** 是骑行、跑步或游泳。**{{label settings.language}}** 列出应用翻译成的语言，算上地区变体共 {{fact app.locales.length}} 种。

## {{label settings.maps}}

**{{label settings.terrain3D}}** 是关、智能或始终。智能是指一条路线的最低点和最高点相差 {{fact maps.smartReliefMetres}} 米或更多时，动态卡片和活动地图用 3D 绘制。**{{label settings.defaultStyle}}** 选底图，**{{label settings.smartFallback}}** 说明智能卫星样式在影像质量差的地方回退到什么。**{{label settings.customiseByActivity}}** 为每种活动类型设置地图样式。热力图和从中隐藏的活动列表也在这里，关闭热力图会删除它的瓦片。

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** 是 {{fact maps.tileBudgetChoicesMb}} MB 里的一个，起始值是 {{fact maps.tileBudgetDefaultMb}}。这里的一兆字节是一百万字节。**{{label settings.clearMapCaches}}** 在有地图缓存可清的时候才显示，它会删掉地图瓦片、热力图瓦片和 3D 预览，用地图时它们会再回来。**{{label settings.clearAllReload}}** 会清掉缓存的活动、轨迹和路线匹配，然后重新下载，演示里用不了。活动和数据流从不按时间删除。

## {{label settings.activityHistory}}

只在连着 intervals.icu 数据源时显示。时间窗口从 {{fact sync.activityDays}} 天开始。滑块只能往更早拉，它会显示大约是多少项活动，以及取回它们至少要多久，因为 intervals.icu 限制了请求它们的速度。
