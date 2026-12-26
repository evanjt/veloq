---
title: 计划训练和路线
description: 从你的 intervals.icu 日历开始一次训练，各个步骤如何运行，以及录制时如何跟随已保存的路线。
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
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
    proof: src/app/sheets/plan-line.tsx
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

如果你在 intervals.icu 里安排训练，Veloq 可以替你把计划启动起来。没有日历的资料库（仅文件、Garmin 或健康资料库）没有计划训练可供选择。

## 从计划开始

打开 **{{label recording.startActivity}}**。今天的计划训练就列在那里。点其中一个旁边的 **{{label recording.startWithPlan}}**，计划就附上了。录制会以该训练自己的运动类型开始，除非你在那个界面上选了同一类的另一种运动，也就是骑行或跑步。所以在计划骑行上选 **{{label activityTypes.VirtualRide}}**，计划会留在室内，在计划跑步上选 **{{label activityTypes.Treadmill}}** 也是一样。选别的运动，或者没选，都会保持训练原本的运动类型，而仅仅是默认的运动类型从不会改动计划。

{{walk feed-record}}

Veloq 会在你开始时复制这份计划。如果你在录制中途去 intervals.icu 修改了训练，录制仍用它开始时的那份副本。完成的活动在上传时会与日历事件配对。

## 从每周计划的一行开始

你自己每周计划里今天的训练和比赛，以及没有指定日期的那些，会列在日历训练的下方，同样带有 **{{label recording.startWithPlan}}**。备注、休假或目标是用来读的，不是用来开始的，所以它们不会出现。已保存的力量训练或复制的训练会按它的组数开始，其他任何一行会开始一次对应运动的普通录制，或者你在同一类里选的那种运动，规则同上。保存时，活动会与这一行关联，已经录制过的行不会再次出现。放弃这次录制，这一行保持原样。这一行从不会发送到 intervals.icu：只有日历训练才会与上传配对。

### 一行中的步骤

当一行的文字能被读成对应运动的步骤时，比如 `4x8min hard, 2min easy`，面板会在文字下方列出这些步骤及其时间和距离，旁边是 **跟随这些步骤**。新建的一行默认关闭这个开关。打开后，从这一行开始的录制会像日历训练那样运行这些步骤。文字读不成步骤的行、已保存的力量训练，以及没有对应解析的运动，都只保留文字，不显示列表也不显示开关。如果你改了文字，让它的读法不同了，开关会自动关掉。

## 步骤如何运行

- 定时步骤按移动时间倒计时，所以暂停不会占用它。
- 按距离设定的步骤在你完成这段距离后结束。
- 两者都没有的步骤会一直等到你点 **下一步**。
- 目标按计划里写的显示，对于功率和心率，旁边还会显示根据你的阈值算出的实际数值，比如 `75% FTP (180 W)`。配速目标保持原样。

步骤切换会显示在录制界面上。它不会语音播报、不会震动，也不会显示在锁屏上，更不会结束一圈。

## 计划的力量训练

计划的力量训练是逐行读取的。像 `Squat 3x10 40 kg rest 90s` 这样的一行会变成一个动作：三组，每组十次，四十公斤，休息九十秒。像 `3x8-12` 这样的范围会按较小的数字计划。Veloq 读不懂的行会作为备注保留，所以什么都不会丢。训练如何录制，见[力量训练](../strength-workouts/)。

## 跟随已保存的路线

在录制界面上，点地图上的路线线条，或者选择 **{{label recording.routeOverlay.title}}**。Veloq 会提供你自己保存的、该运动的、起点在你附近的路线，然后是 **{{label recording.routeOverlay.allRoutes}}**。你选定之前不会跟随任何路线，而且路段是不能跟随的。

跟随时，屏幕会显示剩余距离。下一个转弯会提前显示，偏离路线时会即时提示，Android 上还会震动一次。转弯提示会一直留在屏幕上。开启、关闭和回到路线的规则见[跟随路线](../../routes-and-sections/following-a-route/)。
