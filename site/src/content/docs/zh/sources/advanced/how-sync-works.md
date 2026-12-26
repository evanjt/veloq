---
title: 同步是怎么工作的
description: 每个数据源拉取什么，往回拉多远，多久再问一次，以及什么会让它停下。
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

每个数据源带来数据的方式各不相同。它们都不需要 Veloq 自己的服务器：手机去问数据源，然后把答案存下来。

## intervals.icu

同步在手机上运行，并通过一个应用读取的状态来报告。它分成几个步骤，每一步都是独立的：一个请求失败了，其他的仍然会存下它们拿到的内容。你的登录被拒绝会结束这次运行，因为之后的任何一步都不可能成功。

活动这一步默认拉取最近 {{fact sync.activityDays}} 天，要求更早的范围会把窗口拉宽。健康数据按每次 {{fact sync.wellnessDays}} 天来请求，一直往回走到你最早存下的活动。

日历步骤每次同步都会完整读取向前 {{fact sync.calendarDaysBack}} 天、向后 {{fact sync.calendarDaysOn}} 天的日历，所以在 intervals.icu 上做的配对或编辑会到达手机。每天一次，或者你刷新日历时，会有一份更轻的、涵盖整个日历的索引，找出这个窗口之外的事件。已经消失的事件会保留，不再画在前面。打开 **{{label planExchange.switch}}** 之后，随后的一轮会发送欠着的内容，并读回有变化的部分。参见[交换计划](../../exchanging-plans/)。

最新的五项活动会最先准备好，带着它们的详情、轨迹和间歇，这样第一个界面一出现，你就能在没有网络的情况下打开其中任何一项。

### 同步什么时候会等

- 没有网络时，什么都不发送。网络恢复就是再次询问的信号。
- 服务拒绝之后，同步会等它的冷却时间过去。
- 一次同步用完了它自己的请求额度时，重启不会让它更早开始，因为它会停在同一个地方。下拉刷新会让它开始。
- 服务说不存在的内容（返回 404 或 410），每次应用启动时只会问一次，而不是每次同步都问。

## Garmin

Garmin 密钥会分几轮把活动拉到手机上。一轮会请求从上次列到的那一天以来的活动，并多往回看 {{fact garmin.overlapDays}} 天，因为一项活动可能在做完几天后才上传。手机已经有的活动不会再下载。

第一轮列出 {{fact garmin.firstWindowDays}} 天。在它后面，回填会一个月一个月地往回走，直到你最早的活动。它会记住已经完成的那个月，所以应用被停掉后，下一轮从下一个月开始，走到一半的那个月会重新列出，其中已经存下的活动会跳过。

在 Garmin 应用里手动录入的活动没有可下载的文件，所以会根据 Garmin 为它列出的条目来存：它的名称、运动、开始时间、时长和距离。每一轮还会读取 Garmin 为你来自 Garmin 的活动列出的名称和运动，并跟随在那边做的重命名或运动更改，你在 Veloq 里改过的名称或运动除外。在 Garmin 上删掉的活动会留在资料库里，因为一轮绝不会因为某项活动不在列表里就把它删掉，对比一轮所列天数更早的活动做的改动也不会跟随。

连续五次下载失败，一轮就会停下，因为这时 Garmin 返回的是错误。原始文件一直下载不下来或解码不了的活动，会在之后的几轮里再试，在 {{fact garmin.skipsToGiveUp}} 次之后放弃。Garmin 拒绝一个请求时，这一轮会等过冷却时间再继续。

打开 **{{label experimental.garminBackgroundCheck.title}}**、打开通知并且有 Garmin 密钥时，后台唤醒会运行一次更轻的检查，而不是一整轮。它只列出 Garmin 最近几个本地日，对资料库里没有而且仍是新鲜事的每项活动下载原始文件，存下并通知。它不做回填，不请求健康数据，也不会移动水位线、回填的游标，或者一项活动的失败轮数，所以下一次完整的一轮会发现同样的活动已经存下，并从原来的地方继续。检查遇到 Garmin 的冷却时，什么都不发送。

不管资料库还有什么别的数据源，健康数据都来自 Garmin。每一轮都会重新请求最近 {{fact garmin.wellnessTrailingDays}} 天，因为 Garmin 要到第二天早上才补全一晚的 HRV 和睡眠。每一轮还会再往回走一年，直到连续两年的回答都是空的，或者到了你最早活动的那一天。某一天显示哪个数据源的数值，是另外决定的，见[哪个数值胜出](../which-figure-wins/)。

## 导入的文件

文件没有上游，所以没有什么要同步：文件在你导入时就存下了。

## 往外发送的录制

你录制的活动可以发送到 intervals.icu。它会排队，上传失败会自己重试。每次尝试之后等待时间翻倍，起点是 {{fact uploads.firstRetrySeconds}} 秒，上限是 {{fact uploads.longestWaitMinutes}} 分钟。自动尝试 {{fact uploads.automaticRetries}} 次之后，它会被标为失败，等你处理。上传失败绝不会丢掉录制。

## 移除数据源

移除一个数据源会让它不再添加任何东西。它不会删除它带来的内容：活动和数据仍然留在资料库里，把这个数据源加回来会用同一行。它最后的阈值、体重和资料详情也仍然存着，只在没有已连接的数据源、没有任何一天的健康数据给出这个数值时才回答；把数据源加回来，它们就会恢复到第一位。
