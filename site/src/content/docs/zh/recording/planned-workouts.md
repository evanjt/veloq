---
title: 计划训练和路线
description: 从你的 intervals.icu 日历开始一次训练，各个步骤如何运行，以及录制时如何跟随已保存的路线。
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

如果你在 intervals.icu 里安排训练，Veloq 可以替你把计划启动起来。没有日历的资料库（仅文件、Garmin 或健康资料库）没有计划训练可供选择，但你自己的计划照样可用。怎么写计划见[安排你的训练](../../fitness/planning/)。

## 从计划开始

打开 **{{label recording.startActivity}}**。今天的计划训练就列在那里。点其中一个旁边的 **{{label recording.startWithPlan}}**，计划就附上了。录制会以该训练自己的运动类型开始，除非你在那个界面上选了同一类的另一种运动，也就是骑行或跑步。所以在计划骑行上选 **{{label activityTypes.VirtualRide}}**，计划会留在室内，在计划跑步上选 **{{label activityTypes.Treadmill}}** 也是一样。选别的运动，或者没选，都会保持训练原本的运动类型，而仅仅是默认的运动类型从不会改动计划。

{{walk feed-record}}

Veloq 会在你开始时复制这份计划。如果你在录制中途去 intervals.icu 修改了训练，录制仍用它开始时的那份副本。完成的活动在上传时会与日历事件配对。

## 从每周计划的一行开始

新的跑步、骑行或游泳行在保存前可以从 **{{label weekPlan.buildSteps}}** 取用步骤。修改已保存训练的步骤后，Veloq 会列出存有其副本的未来条目，每条配一个开关。打开需要同步修改的条目，然后点应用。点一次撤销即可全部恢复。你之后改过的副本和已经过去的日子不会列出。

你自己每周计划里今天的训练和比赛，以及没有指定日期的那些，会列在日历训练的下方，同样带有 **{{label recording.startWithPlan}}**。备注、休假或目标是用来读的，不是用来开始的，所以它们不会出现。包含力量训练的一行，会从它自己的副本开始，那份副本是你把训练放到这一行上时取的，所以之后无论修改还是删除已保存的训练，都不会动到已经安排好的行。复制的训练会按它的组数开始，其他任何一行会开始一次对应运动的普通录制，或者你在同一类里选的那种运动，规则同上。保存时，活动会与这一行关联，已经录制过的行不会再次出现。放弃这次录制，这一行保持原样。除非你在 **{{label planReminder.pageTitle}}** 页面打开 **{{label planExchange.switch}}**，否则这一行只留在 Veloq 里。打开后，这一行会连同它的日期、运动、文字、时间、距离、步骤和备注一起发送，配对也可以一并发送。关闭时，上传只带上日历训练的编号，和以前一样。参见[交换计划](../../sources/exchanging-plans/)。

## 选择录制所对应的条目

录制的回顾页里，如果录制来自某个条目，或者本周有一个未完成的条目，就会有一行 **{{label recording.plan.row}}**。它显示这个条目，或者 **{{label recording.plan.choose}}**。点一下可以改选本周另一个未完成的条目，不论是你自己的还是来自日历的，或者选 **{{label recording.plan.none}}**。它从不发问，也从不卡住保存。这个选择会立刻存在 Veloq 里，不需要网络，所以该条目马上就显示为已完成。只有当所对应的条目就是你开始时所用的那个训练时，日历训练的编号才会随上传发给 intervals.icu。任何其他选择，或者不选，都不会发送编号。从某个条目开始后选了不选，活动就不属于任何计划，所以日历自己的配对也不会把它带回来。

### 一行中的步骤

当一行的文字能被读成对应运动的步骤时，比如 `4x8min hard, 2min easy`，面板会在文字下方列出这些步骤及其时间和距离，旁边是 **跟随这些步骤**。新建的一行默认关闭这个开关。打开后，从这一行开始的录制会像日历训练那样运行这些步骤。文字读不成步骤的行、已保存的力量训练，以及没有对应解析的运动，都只保留文字，不显示列表也不显示开关。如果你改了文字，让它的读法不同了，开关会自动关掉。

文字里的目标会成为这一步的目标。所以自行车训练里的 `4x8min @ 95-100%, 2min easy` 会执行四个 8 分钟的步骤，目标是 FTP 的 95 到 100 %，录制时会显示步骤条。Veloq 能读 `% FTP`、瓦特、功率区间、`% LTHR`、`% max HR`、bpm、心率区间，以及像 `4:30/km` 这样的配速。没有写明度量的百分比或区间按功率算，而且只限自行车训练。百分比会按为这项运动存下的阈值换算成瓦特或 bpm。没有存阈值时，百分比就原样保留。写了两个目标的文字，或者 Veloq 无法归位的目标，仍然只是文字。 <!-- figure: an example of a line's words, not a stored figure -->

## 事后把活动给一个条目

从计划界面打开这个条目的那一天。今天或更早某天、还没有活动的训练或比赛，会显示 **{{label weekPlan.chooseActivity}}**。点它，再从列表里挑。条目当天自己的活动排在最前，然后是最近的几天，箭头每次翻一周。不会替你选。点一行就把这项活动给了这个条目，并关闭列表。

已经属于另一个条目的活动，会在它那一行写明，选它就会把它移过来：提示会写出它原来所在的条目。条目有了活动之后，它的菜单提供 **{{label weekPlan.changeActivity}}**、**{{label weekPlan.addAnotherActivity}}** 和 **{{label weekPlan.removeActivity}}**，每一项都是一次修改，附带一次撤销。移除一个由 intervals.icu 配对的活动，会让它不属于任何计划，所以下一次同步不会把它带回来。由 intervals.icu 做的配对会写 **{{label weekPlan.pairedOnSource}}**。你自己的条目，以及从日历收到的训练和比赛，做法都一样，也不会向 intervals.icu 发送任何东西。另一天的活动仍留在它自己的那一天。只是条目把它显示为已完成。

## 从活动里选择条目

对应某个计划条目的活动，会在它的标签下显示一行 **{{label weekPlan.planRow}}**，写着条目的名称和日期。点它可以打开那一天。没有条目时，页面什么都不画，也不提出任何建议。

活动的菜单里有 **{{label weekPlan.addToPlan}}**，已有条目时则是 **{{label weekPlan.changePlanEntry}}**。列表显示本周的条目，活动自己的那天排在最前，箭头翻周。已经有活动的条目会写明这一点，这项活动会加在它旁边。列表底部的 **{{label weekPlan.newFromActivity}}** 会取活动的日期、运动和名称，并把计划的时间和距离留空。**{{label weekPlan.notInPlan}}** 只在活动已有条目时显示。每一个选择都是一次修改，附带一次撤销。

## 步骤如何运行

- 定时步骤按移动时间倒计时，所以暂停不会占用它。
- 按距离设定的步骤在你完成这段距离后结束。
- 两者都没有的步骤会一直等到你点 **{{label recording.workoutNext}}**。向导会在这一步旁边写 **{{label recording.workoutPressNext}}**，并且不显示倒计时。
- 渐变步骤显示你已经达到的目标，所以从 100 W 渐变到 200 W 的中途，向导读作 150 W。
- 目标按计划里写的显示，对于功率和心率，旁边还会显示根据你的阈值算出的实际数值，比如 `75% FTP (180 W)`。配速目标保持原样。

保存时，Veloq 会把每一步的开始和结束时间随活动一起保存，活动的图表标签会把它们显示在 **{{label activityDetail.planSteps.title}}** 下。参见[活动详情](../../activities-and-the-map/inside-an-activity/)。回顾里的裁剪会像移动分圈那样移动这些步骤，整段被裁掉的步骤就没有了。你没有走到的步骤会留在列表里，写作 **{{label activityDetail.planSteps.notReached}}**。很长的计划会保留步骤但去掉它们的文字，长到那样还装不下的就一步也不保留。无论哪种，活动都会保存。

步骤切换会显示在录制界面上。锁屏会显示当前这一步、它的目标，以及剩下的时间或距离，比如 `Step 3 of 8 · 250–270 W · 2:40 left`：在 Android 上显示在通知里，在 iPhone 上显示在实时活动里。既不按时间也不按距离设定的步骤，会写明它在等你。步骤切换不会语音播报。每个结束的步骤都会在它自己的边界处结束一圈，所以分圈与计划吻合。只有你在训练计划页面打开了每步震动，手机才会在每次切换时震动一下，那个选项在你打开之前都是关的。

## 把步骤分享为训练文件

打开本周计划里一条已保存、能读成步骤的行，**{{label weekPlan.shareFit}}** 会把这些步骤作为 FIT 训练文件发出，能读训练文件的应用或设备可以打开它。阈值的百分比会根据你存下的阈值换算成瓦特或每分钟心跳。文件装不下的目标会被省去，面板会在按钮上方写明哪一步丢了什么：渐变保留为它的范围，一段区间范围保留为它的第一个区间，没有存阈值的百分比会被丢掉，超出字段的备注会被截断。分享前先编辑并保存这一行，因为文件是由已保存的行生成的。

## 计划的力量训练

计划的力量训练是逐行读取的。像 `Squat 3x10 40 kg rest 90s` 这样的一行会变成一个动作：三组，每组十次，四十公斤，休息九十秒。像 `3x8-12` 这样的范围会按较小的数字计划。Veloq 读不懂的行会作为备注保留，所以什么都不会丢。训练如何录制，见[力量训练](../strength-workouts/)。

力量训练的回顾页在它的名称下面，有同样的 **{{label recording.plan.row}}** 一行。这个选择会随训练一起保存，所以一次自动保存的训练，不论是重新开始之后还是长时间等待之后，都会对应你在那里选的条目。

## 跟随已保存的路线

在录制界面上，点地图上的路线线条，或者选择 **{{label recording.routeOverlay.title}}**。Veloq 会提供你自己保存的、该运动的、起点在你附近的路线，然后是 **{{label recording.routeOverlay.allRoutes}}**。你选定之前不会跟随任何路线，而且路段是不能跟随的。

跟随时，屏幕会显示剩余距离。下一个转弯会提前显示，偏离路线时会即时提示，Android 上还会震动一次。转弯提示会一直留在屏幕上。开启、关闭和回到路线的规则见[跟随路线](../../routes-and-sections/following-a-route/)。
