---
title: 后台任务
description: 后台任务界面列出什么，任务的页面显示什么，以及一次运行的详情怎么说明它是怎么结束的。
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

你很少需要做什么。Veloq 会在没人吩咐时做一些事：获取新活动，下载它们缺的读数，找出你的路段，写备份。后台任务界面会告诉你这些事里有没有需要你的，然后是哪些在运行、哪些在等待。

## 打开这个界面

后台任务的标记在首页、体能、洞察、地图和设置的标题栏里。按一下，从它里面展开的那一栏就会打开这个界面。

## 标题行

界面打开时有一行字。**{{label backgroundJobs.headlineNothing}}** 表示没有任务在等你。否则它会写成，比如“1 job needs you”。下面第二行统计在运行和在等待的数量，比如“2 running, 3 waiting”。

{{walk background-jobs}}

## 每一块要你做什么

- **{{label backgroundJobs.needsYou}}**：提前停下的任务，因为 Garmin 密钥被拒绝而被搁置的任务，或者自己关闭了之后的 Garmin 自动替换。打开它，用它提供的控件。界面上别的地方都不会要你动手。
- **{{label backgroundJobs.runningNow}}**：正在工作的任务，带进度条和计数。它们不需要你做什么。
- **{{label backgroundJobs.waitingBlock}}**：还有活要干、会自己重新开始的任务，等当天的请求额度重置、你重新联网，或者另一个任务结束时就开始。每一行都会写明它在等什么。
- **{{label backgroundJobs.recent}}**：最近三次添加、更改或移除了东西的运行。按一下就能打开那次运行。

一个任务只会出现在一个块里。你暂停的任务显示为 **{{label backgroundJobs.row.paused}}**，在你恢复之前，它待在“全部任务”下面。

## 全部任务

**{{label backgroundJobs.allJobs}}** 默认是折叠的。展开它能看到其余所有任务，分成这几组：**{{label backgroundJobs.group.syncAndDownloads}}**、**{{label backgroundJobs.group.sectionsAndRoutes}}**、**{{label backgroundJobs.group.libraryUpkeep}}**、**{{label backgroundJobs.group.maps}}** 和 **{{label backgroundJobs.group.backupsAndExports}}**。每一行会写明这个任务上次运行的时间，或者在它没有事可做时写“{{label backgroundJobs.notNeededYet}}”。很多任务会一直闲着。你没用到的功能对应的任务从不运行。

## 更新或恢复之后

**{{label backgroundJobs.group.libraryUpkeep}}** 里有两个任务，只有在更新或恢复留下了活儿的时候才有事做。其余时间它们都闲着。

| 任务 | 它做什么 |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | 根据已经在你手机上的内容，为 Veloq 开始保存这些数据之前存下的活动，算出最佳成绩、区间用时、曲线数据和地图线条。它的进度条按活动计数。**{{label backgroundJobs.controls.runNow}}** 会立刻开始它。 |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | 在重建之后把你资料库的其余部分搬过来。同步、路段查找和下载都要等它，它们的行里会写出它的名字。它不能被停止，否则它们会把它正在搬的东西又取一遍。 |

## 任务的页面

按一下某一行，就会打开那个任务的页面。它会说明这个任务是干什么的，然后显示：

- **{{label backgroundJobs.page.source.intervalsIcu}}**：来源部分写出这个任务从哪个服务取得数据：intervals.icu、Garmin、地图瓦片服务器，或者你为备份选的位置。不向任何服务请求的任务，写 “{{label backgroundJobs.page.source.thisDevice}}”。同步、读数和海拔下载以及重新获取，还会写 “{{label backgroundJobs.page.source.weather}}”。天气包含在 intervals.icu 本来就发来的活动数据里，没有任何任务去查它。
- **{{label backgroundJobs.page.progress}}**：总共多少活动、完成了多少，以及运行时的速率和剩余时间。
- **{{label backgroundJobs.page.limits}}**：这个任务已经用掉的、当天向 intervals.icu 发出的请求额度的比例，以及它什么时候重置；服务器或请求上限让它停下时的搁置；还有它在等的那个任务。
- **{{label backgroundJobs.errors.title}}**：出了什么问题，按原因分组并带计数。按一个原因，就会打开因它失败的那些活动。
- **{{label backgroundJobs.page.runs}}**：最近的几次运行，每次都带着运行时间、做了什么、怎么结束的以及用了多久。**{{label backgroundJobs.page.olderRuns}}** 会载入更早的运行。

等待只会说一次，放在标题下面，比如“今天的下载额度被其他活动数据用完了，11:18 恢复”。**{{label backgroundJobs.page.limits}}** 保留已用的比例和它什么时候重置，用不了的控件会给出它自己的原因。

**{{label backgroundJobs.jobTitle.originalFiles}}** 会说明它为什么存在：从 0.5 版起，Veloq 会把每项活动的原始文件保存在你的手机上，所以你的资料库由你自己来备份。文件一次来几个，在后台到达，其他事情都不用等它们。

### 放过一个失败的活动

有些活动永远下载不下来：服务器每次都拒绝它们，或者文件读不出来。在轨迹、读数、海拔和原始文件的下载上，错误列表里的每一项活动都有 **{{label backgroundJobs.errors.leaveAlone}}**。之后任务不再请求它，也不再把它算作错误，**{{label backgroundJobs.controls.retryFailed}}** 也会把它排除在外。什么都不会被删除。

被放过的活动会在错误的底部计数。按那一行会列出它们，每一项都有 **{{label backgroundJobs.errors.askAgain}}**，它会把这项活动放回错误里。intervals.icu 上这项活动有了新版本，它会自己回来。

Garmin 拉取在运行时提供“暂停”和“取消运行”。暂停会持续到你恢复，恢复会从拉取到的那个月接着做。“取消运行”会结束这一轮，不会搁置任何东西。当 Garmin 拒绝密钥时，页面会提供一个指向 Garmin 页面的链接，在那里更换密钥。

**{{label backgroundJobs.jobTitle.garminSwap}}** 只有在实验性功能里选了 Garmin 更新时，才会在 **{{label backgroundJobs.group.syncAndDownloads}}** 下有一行。**{{label backgroundJobs.controls.pause}}** 和 **{{label backgroundJobs.controls.resume}}** 会关闭和打开自动替换，和 Garmin 页面上是同一个开关，**{{label backgroundJobs.controls.runNow}}** 会立刻检查最近 48 小时的 Garmin 导入。当 Garmin 或 intervals.icu 拒绝一次替换时，开关会自己关上，这一行移到 **{{label backgroundJobs.needsYou}}**，它的页面会说明原因。恢复会把它重新打开。

各个控件做什么：

- **{{label backgroundJobs.controls.pause}}** 让任务不再继续请求更多，直到你恢复它。
- **{{label backgroundJobs.controls.resume}}** 从它停下的地方接着做。
- **{{label backgroundJobs.controls.runNow}}** 现在就开始这个任务，不等它轮到。取消之后它也会提供，在重建、离线地图和录制上传上。
- **{{label backgroundJobs.controls.cancelRun}}** 在下一个安全的点结束这次运行。取消会丢掉什么，取决于任务。取消的路段搜索会丢弃它到目前为止的工作，取消的备份会丢弃正在写的文件，取消的重建会等到你按 **{{label backgroundJobs.controls.runNow}}** 或者下次启动，取消的导入会保留已经存下的内容。
- **{{label backgroundJobs.controls.slowerPace}}** 让升级后的追赶回到较慢的速度，保持在每天的额度之内。
- **{{label backgroundJobs.controls.retryFailed}}** 为任务放弃了的那些活动再请求一次。
- **{{label backgroundJobs.controls.downloadMoreToday}}** 让原始文件任务动用今天剩下的请求额度，超过它平时的每日用量，并立刻开始一轮。它下面的一行写明多用多少。今天没有余地时它是灰的，并写出一天什么时候重置。它在原始文件的页面上，也在“备份与恢复”的追赶进度下。

用不了的控件会说明原因：这个任务在等另一个任务，路线匹配已关闭，没有事可做，你离线或已退出登录，或者搁置会持续到它写明的某个时间。

{{walk background-job-page}}

## 备份

备份任务在 Veloq 写手机上的备份文件时，以及把副本发送到每个备份位置时运行。写好文件还不算完。有哪个位置还没拿到它的副本，任务就不会显示为完成：

- 副本仍然欠着的时候，任务会等待，下一次同步、启动或重新联网时会再发送。离线时，它会等连接。
- 拒绝登录、已满，或者在它的文件夹或路径上连不上的备份位置，会立刻需要你。任务会移到“需要你”那一块，并写出那个位置的名字。
- 没有响应的备份位置，只有失败了三天之后才需要你，所以离线一晚上绝不会变红。“备份与恢复”界面给出同样的结论。

在备份自己的页面上，**{{label backgroundJobs.page.destinations}}** 列出每个备份位置。已经收到副本的，写已发送和时间。还欠着副本的，写从某个日期起欠着，并带有 **{{label backgroundJobs.page.sendAgain}}**，它会重试欠着的副本。**{{label backgroundJobs.page.backupSettings}}** 会打开备份设置，你在那里选备份位置。

“取消运行”也会在手头这个位置完成之后停止发送。没轮到的那些位置仍然欠着它们的副本。

## 一次运行的详情

按一次运行，就会打开它的详情：

- **{{label backgroundJobs.run.why}}**：这次运行结束的原因，以及它留给以后的运行什么，或者说它什么都没留下。
- **{{label backgroundJobs.run.when}}**：它什么时候开始和结束，用了多久。
- **{{label backgroundJobs.run.counts}}**：它接手、添加、更改、撤下和失败的数量，各按任务自己的计数单位，比如活动、路段、图块或文件。任务不统计的数量不会显示。等待海拔的重建，会在海拔下载完成之前，用 **{{label backgroundJobs.run.countsOwed}}** 取代这些数量。

- **{{label backgroundJobs.run.size}}**：对分部分运行的任务，写出它这次处理的 **{{label backgroundJobs.run.partLabel}}**（备份的记录、活动或健康数据，离线地图的地面或地形）和 **{{label backgroundJobs.run.bytes}}**，用十进制单位。任务页面上这次运行的那一行，把这两项写在同一行。在 Veloq 开始保存它们之前的运行，两项都不显示。
- **{{label backgroundJobs.run.phases}}**：对给各个步骤计了时的运行，按步骤运行的顺序列出每一步和它用的时间。不到一秒的步骤会这样写明。

同步会写出它添加和更改的活动，把从 intervals.icu 离开的活动算作撤下，哪怕只是移除了东西，也会留下一次运行。被移除的活动，会写在这个活动自己的历史里。

在计数下面，这次运行会写出它动过的东西，每一类东西各一组，并写明对它做了什么。**{{label backgroundJobs.run.groups.trigger}}** 写出唤醒它的那些活动。它形成、重新切分、合并或拆散的路段和路线，来自它们各自的历史，所以你在同一秒里手动重新切分的路段仍归你，不会被列为这次运行的。每一组给出完整的数量和前 50 项，**{{label backgroundJobs.run.showMore}}** 会载入其余的。

按一个路段，会在路段的历史里打开那一次变更，路段已经不在了也能打开。路线、活动和录制会打开它们自己的页面。已经被移除的活动会按名称列出，但打不开任何页面。

导入的错误会写出文件自己的原因：不是活动、是路线、扫描之后改过、被排除、解码失败、已加密、太大或者格式不受支持。动过导入的运行，会打开那次导入的条目。

失败的是这次运行自己的清单：每一项都带着失败的原因，后来的运行把它处理掉之后，它仍然在那里。在 Veloq 开始记录每次运行动过什么之前的运行，会写“{{label backgroundJobs.run.notListed}}”，并改为显示当时仍然存在的 **{{label backgroundJobs.errors.title}}**。

**{{label backgroundJobs.run.openJob}}** 会带你到这个任务的页面，它的控件在那里。

{{walk background-job-run}}

一次运行以下面某一种方式结束：

- {{label backgroundJobs.run.end.finished}}。
- {{label backgroundJobs.run.end.dayShareSpent}}。
- {{label backgroundJobs.run.end.serverWait}}。
- {{label backgroundJobs.run.end.offline}}。
- {{label backgroundJobs.run.end.stopped}}。
- {{label backgroundJobs.run.end.appClosed}}。
- {{label backgroundJobs.run.end.outOfReach}}。
- {{label backgroundJobs.run.end.storageFull}}，用于离线地图。
- 它失败了，并写明了原因。

在 Veloq 开始记录每次运行的结束方式之前记录的运行，会写“{{label backgroundJobs.run.end.unknown}}”。

## 资料库检查发现了什么

资料库检查的页面以一句话打头，说明上一次检查：它什么时候运行，以及它是什么都没发现、重建了索引、发现有违反资料库规则的行、发现了损坏，还是没能运行、之后会再试。它重建的索引和 SQLite 报告的行，都放在 **技术详情** 后面。

资料库重建时若有些活动没能保留，该页面上会有一行。点它可以列出丢失的内容，每条按日期、运动和来源显示。

## 完整日志

**{{label backgroundJobs.log.open}}** 是界面上的最后一行，它会打开 Veloq 做过的一切，从新到旧，按天分组。一次运行，加上它改动的路段、路线和活动，合成一个条目。没有运行做出的改动自成一条：你改了名的路段，来源拿走的活动。新活动的提醒、Garmin 检查、重建的资料库文件、应用更新、恢复的备份，以及清除派生数据，也各有一行。

顶部的筛选条可以把它缩小到 **{{label backgroundJobs.log.filter.sections}}**、**{{label backgroundJobs.log.filter.routes}}**、**{{label backgroundJobs.log.filter.activities}}**、**{{label backgroundJobs.log.filter.downloads}}**、**{{label backgroundJobs.log.filter.backups}}** 或 **{{label backgroundJobs.log.filter.problems}}**。什么都没改的运行和细枝末节，在你打开 **{{label backgroundJobs.log.showQuiet}}** 之前不会碍事。**{{label backgroundJobs.log.showOlder}}** 会载入已显示条目之前的条目。

按一个条目，会打开它所涉及的东西：一次运行打开它的详情，路段、路线或活动打开它自己的页面。资料库已经没有的东西是纯文字，什么都不打开。

任务页面的末尾是 **{{label backgroundJobs.log.openJob}}**，它会打开只看这个任务运行的日志。

底部写明日志从什么时候开始。日志属于这部手机上的资料库，没有任何备份会带上它，所以恢复的备份会让它重新开始。退出登录会清空它。
