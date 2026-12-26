---
title: 你的第一次活动
description: 从动态页开始一次录制，运动时屏幕上显示什么，以及停止后录制会怎样。
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

录制不需要手表或传感器。手机的 GPS 就足够走路、跑步或骑车了，同一个界面还能记录室内训练或一场网球。

## 开始

点 **{{label navigation.feed}}** 标签页上的圆形按钮。它会打开 **{{label recording.startActivity}}**。

{{walk feed-record}}

从标签里选一种运动。你最近用过的几种排在最前面，**{{label recording.moreSports}}** 会显示完整列表。每种运动属于三种模式之一：

- **使用 GPS**（距离、速度和地图）。
- **室内**（骑行台、跑步机、泳池）：不需要 GPS，如果你有传感器，数据就来自传感器。
- **手动记录**：开始按钮会打开一个表单，而不是一个计时器。你输入的时长在你点 **{{label recording.continue}}** 的那一刻结束，所以活动是在那么久之前开始的。

然后点开始按钮，上面写着它要开始的运动。

如果你还没有登录任何账号，录制界面会先请你登录。使用 Garmin 登录的资料库、仅文件资料库或演示模式也可以录制。这些会把活动留在手机上，因为 Veloq 没有地方可以发送。

## 运动时

屏幕会显示计时和该运动的各项数据，GPS 活动还有地图。在你另行选择之前，显示的数据是你配对的传感器和录制本身能提供的：速度或配速、距离、移动时间和爬升，有传感器提供时还会加上心率、功率和踏频。长按某个数据可以更改显示哪些。你对自行车活动做的更改只对自行车活动有效，跑步有它自己的设置。暂停、分圈和结束都在同一个界面上，还有一个锁定，防止口袋里误触结束训练。锁上手机或切到别的应用，录制都会继续。在任何界面点 **{{label recording.returnToRecording}}** 就能回到它。

位置如何过滤，以及什么时候停下会变成暂停，见 [GPS 和自动暂停](../advanced/gps-and-auto-pause/)。

## 停止时

**{{label recording.reviewActivity}}** 会根据一天中的时间和运动类型填好名称。给它选一个类型并写点备注。如果你在 GPS 轨迹上停得晚了，就在地图上点 **{{label recording.trim}}**，裁掉两端。然后保存、继续或放弃。

Veloq 会先保存到手机上。第一次保存后可以上传时，它会询问 **{{label recording.autoUploadQuestionTitle}}**。**{{label recording.autoUploadQuestionUpload}}** 会打开自动上传，**{{label recording.autoUploadQuestionKeep}}** 则会把你的录制留在手机上，直到你自己去发送。

intervals.icu 确认上传后，Veloq 会把活动读回来，并删除自己的那份录制。留下来的是资料库里已同步的活动，而不是第二份副本。

## 被中途打断时

录制运行期间会持续备份。如果手机重启或系统关闭了 Veloq，打开录制界面，它会提示你继续。见[继续一次录制](../advanced/resuming-a-recording/)。
