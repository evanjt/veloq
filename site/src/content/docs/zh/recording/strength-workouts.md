---
title: 力量训练
description: 逐组录制举铁训练，组间休息，设置杠铃杆和杠铃片，以及把训练导入导出。
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
---

力量训练是逐组录制的，没有计时和地图。Veloq 会保存每一组的重量、次数和休息时间，如果配对了传感器，还有心率。

## 开始

打开 **{{label recording.startActivity}}**，选择“力量训练”并开始。开始界面提供：

- **{{label strength.recorder.startEmpty}}**。
- **{{label recording.startWithPlan}}**，当你的日历里今天有力量训练时出现。
- **{{label strength.recorder.logPast}}**，一个表单，用于补记你没有实时录制的训练。
- **{{label strength.recorder.import}}**，用于导入训练文件。
- 最近训练的列表，可以再来一次。动作相同的两次训练算作一条。
- **{{label strength.recorder.savedWorkouts}}** 和 **{{label strength.recorder.removedWorkouts}}**，后者可以恢复。已保存的训练可以在手机上开始和分享。重命名或删除要在已关联的浏览器里做，不能在手机上做。

{{gallery strength-start history}}

## 训练中

每个动作的每一组占一行：重量、次数和一个勾。点数字可以输入，这一组完成后点勾。对某一组的修改会向下延续到下面数值相同的各组。一组的菜单可以把它标为热身、左侧或右侧，或者让它排在下一个。动作的菜单可以设置它的休息、移除它，或者与上面或下面的动作组合。

两个动作组合起来是 **{{label strength.recorder.superset}}**，三个或更多是 **{{label strength.recorder.circuit}}**。它们逐组交替进行，休息要等这一轮结束。

你添加的动作会带入上一次做过它的训练里的各组，并标出是多久以前的，所以你可以从上次的基础上开始。第一次做的动作从一个空白组开始。

{{gallery strength-live-workout mid-set}}

底部的栏显示当前这一组。休息时它会倒计时，旁边有一个按钮可以加长或缩短休息，还有一个按钮用来开始下一组。

结束一组时，它的面板会显示你完成的次数，并在确认按钮里从 {{fact recording.setConfirmSeconds}} 开始倒计时。不去管它，倒计时归零时次数就会被确认。点一下面板会停止倒计时，这一组会等你自己确认。

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** 用大号字体一次显示一组，带有休息倒计时和锻炼到的肌肉。点右下角的收起按钮，或者返回，就会回到完整的训练界面，当前仍是同一组。

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

在 Android 上，运行 Veloq 数据字段的 Garmin 手表会陪你一起跟随训练。训练开始时和你在手机上每次修改之后，它都会收到计划，在手表上按一下分圈键，这里的这一组也会被勾上。标题里有一个小小的手表标记，说明手表是已连接、还在等待计划，还是不再响应。**{{label strength.watch.undo}}** 会撤销手表上的上一次按键，手表也会跟着退回。没有手表时，什么都不会变。手表迟到发来的一组仍然算数：即使你已经在手机上停止或结束了训练，它也会进入训练，而你在这里放弃的训练，会在 {{fact recording.watchKeepDays}} 天内被隐藏保留，以防手表还有话要说。

要在手机锁屏时继续接收手表的数据，Android 需要 Veloq 拥有附近设备权限。如果你拒绝，Veloq 在屏幕上时手表仍会跟随。

休息默认是关闭的，要你打开才行。在 **{{label recording.settings}}** 里选一个默认值，或者为某个动作单独设置。休息结束时，你会收到带有下一组的通知，Android 和 iPhone 都有，这样你可以离开屏幕。在 Android 上，通知有时可能会迟到，因为 Veloq 不会申请精确闹钟。

如果你忘了结束，在 {{fact recording.forgottenHours}} 小时内没有勾选任何内容后，Veloq 会询问是否按你最后一次操作的时间结束这次训练。每一次修改都是随改随存的，所以关掉应用不会丢任何东西。

## 杠铃杆和杠铃片

在 **{{label recording.settings}}** 下的 **{{label strength.equipment.title}}** 界面，你可以列出自己有的杠铃杆、杠铃片，以及固定重量的哑铃和壶铃。

{{walk recording-equipment}}

列好之后，专注视图会显示每一侧该放哪些杠铃片。它先用最少的片数，再优先用最重的。凑不出来的重量，会报告下面和上面最接近的那两个。杠铃动作会先推荐杠铃杆，然后才是曲杆。**{{label strength.equipment.share}}** 和 **{{label strength.equipment.import}}** 可以在手机之间转移这套设置。

## 用手表一起录制

一次举铁训练可以同时在这部手机和一块手表上录制。手机上的录制是你在这里做的那次训练，有它的组数、次数和休息。手表的录制是手表自己的文件，带有手表测到的读数，它会通过它所来自的任一已连接数据源到达 Veloq。

当两者同时运行的时间至少达到较短那一个的一半时，Veloq 会把它们合成一次训练，详见[哪个数值胜出](../../sources/advanced/which-figure-wins/)。如果没有合并，你可以自己配对。在这部手机上打开那次举铁训练，选择 **{{label strength.pairWithWatch}}**，然后选中那一天的录制。这时手机上的各组会在这一次训练里取代手表的各组，手机的文件会与手表的文件一起保留。

在这次举铁训练的 **{{label activity.places.title}}** 列表里点 **{{label strength.unpair}}**，会把两者都恢复原样：手机上的举铁训练会根据它自己的文件重新存储，手表的各组也会回来。

手动配对的会在之后的同步中一直保持配对，手动拆开的也一直保持拆开。Veloq 不会自己再把拆开的录制重新配对。

手机上的举铁训练和任何录制一样会发送到 intervals.icu。如果 intervals.icu 已经有手表的那份副本，就不会再为手机上的举铁训练发送更多内容。否则，它会作为配对训练的一部分发送。

## 结束

结束时会显示时长、组数、总训练量，如果有的话还有平均心率。给这次训练起个名字。

热身组不会进入保存的文件和摘要。如果你在录制设置里保持开启 **力量训练摘要**，每个动作的一行会写进 intervals.icu 上该活动的描述，然后才是你自己的备注。

训练的上传遵循与任何录制相同的规则。见[你的第一次活动](../your-first-activity/)。其余的休息、杠铃片和限制的数字，见[休息和杠铃片](../advanced/rest-and-plates/)。
