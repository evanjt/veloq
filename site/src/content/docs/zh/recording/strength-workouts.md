---
title: 力量训练
description: 逐组录制举铁训练，组间休息，设置杠铃杆和杠铃片，以及把训练导入导出。
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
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
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

力量训练是逐组录制的，没有计时和地图。Veloq 会保存每一组的重量、次数和休息时间，如果配对了传感器，还有心率。

## 开始

打开 **{{label recording.startActivity}}**，选择“力量训练”并开始。开始界面提供：

- **{{label strength.recorder.startEmpty}}**。
- **{{label strength.build.title}}**，只保存一个训练，不开始它。见下文。
- **{{label recording.startWithPlan}}**，当你的日历里今天有力量训练时出现。
- **{{label strength.recorder.logPast}}**，一个表单，用于补记你没有实时录制的训练。
- **{{label strength.recorder.import}}**，用于导入训练文件。
- 最近训练的列表，可以再来一次。动作相同的两次训练算作一条。
- **{{label strength.recorder.savedWorkouts}}** 和 **{{label strength.recorder.removedWorkouts}}**，后者可以恢复。已保存的训练可以在手机上开始和分享。重命名或删除要在已关联的浏览器里做，不能在手机上做。

{{gallery strength-start history}}

## 制订训练

**{{label strength.build.title}}** 按顺序列出你的动作。每个动作有自己的组，点一组会打开用小键盘输入次数或时间、重量和热身的面板。**{{label strength.recorder.addExercise}}** 会打开动作选择器。两个按钮可以把动作上移或下移，**{{label strength.recorder.groupWithNext}}** 会把它和下一个动作编成一组。一个动作之后，或者一组动作之后的休息，各有自己的步进器。什么都不需要拖动。

你制订的每一组都是计划的组。没做的事就不算做过。保存的训练需要一个名称，它会出现在 **{{label strength.recorder.savedWorkouts}}** 下。

同一个页面也可以从力量训练日的计划条目打开：**{{label weekPlan.buildWorkout}}** 会为这个条目建一份它自己的副本，**{{label strength.build.saveForReuse}}** 还会把它另存为一个保存的训练。之后再修改保存的训练，绝不会改动由它建出的条目。条目的时间除非你自己输入，否则保持空白，因为 Veloq 不会根据组数算出一个时间。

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

在 Android 上，运行 Veloq 数据字段的 Garmin 手表会陪你一起跟随训练。训练开始时和你在手机上每次修改之后，它都会收到计划，在手表上按一下分圈键，这里的这一组也会被勾上。标题里有一个小小的手表标记，说明手表是已连接、还在等待计划，还是不再响应。**{{label strength.watch.undo}}** 会撤销手表上的上一次按键，手表也会跟着退回。没有手表时，什么都不会变。手表迟到发来的一组仍然算数：即使你已经在手机上停止或结束了训练，它也会进入训练，而你在这里放弃的训练，会在 {{fact recording.watchKeepDays}} 天内被隐藏保留，以防手表还有话要说。每一次按键都会找到它所对应的那一组，即使你在这期间在这里添加或删除了一些组。同一组的次数或重量在两边都改了，以较晚的那次修改为准。

标题栏里有计时和已完成的组数。有心率传入时，它还会在最近几分钟的曲线旁显示最新的读数。

{{gallery strength-live-header heart-rate}}

点手表标记会打开 **{{label strength.watch.sheet.title}}**。它写出手表的名称，说明 Veloq 上次收到它的消息是多久以前，并说明计划已经在手表上，还是仍在路上。出了问题时，会有一个按钮提供修复办法，比如重新发送计划。底部的一行会打开 Garmin 手表页面。

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

在手表上暂停这次举铁，手机会跟着。屏幕换成 **{{label strength.recorder.pausedOnWatch}}**，写出暂停时已经进行了多久，以及你当时的各组。**{{label strength.recorder.resumePaused}}** 会把这次举铁交还给手机。**{{label strength.recorder.finishPaused}}** 会进入回顾，在暂停处结束这次举铁。如果手表随后不再有动静，Veloq 会提出按它暂停的时间结束这次举铁。

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

为今天或本周任何一天安排了力量训练？没有举铁在进行时，它会排在手表开始列表的最前面，紧跟在空白举铁之后，标注为今天或任意一天。从那里开始，举铁就按这个条目自己的组来进行，你结束时会对应这个条目。放弃这次举铁，条目仍保持未完成。只有文字的条目没有组，所以不会列出。列表发出之后你已经完成或删除的条目，开始不了任何东西，手表会重新收到列表。

上一个训练还停在回顾页，你就在手表上开始了下一个？没有问题。Veloq 会用惯常的名称保存已停止的训练，包含你勾选的每一组，新的训练继续进行。没有勾选任何组的已停止训练，会被搁置而不是保存。

关于这条链接的一切都在一个页面上：**{{label remoteLink.title}}**，然后是 **{{label remoteLink.groupWatches}}** 下的 **{{label garminWatch.title}}**。顶部的卡片写出手表的名称，说明链接的状态（已连接、计划在路上、计划在手表上、够不着），需要时还会提供下一步，比如 **{{label garminWatch.action.sendPlanAgain}}**。**{{label garminWatch.sections.title}}** 列出手表持有的内容，以及已发送但尚未确认的内容。**{{label garminWatch.syncNow}}** 会发送手表缺少的部分，并询问它持有什么。**{{label garminWatch.helpTitle}}** 折叠着设置步骤、举铁屏幕的安装状态、一个测试按钮，以及这条链接最近的活动。

Veloq 屏幕要加到手表上，每种运动加一次。步骤见[Garmin 手表](../garmin-watch/)。

要在手机锁屏时继续接收手表的数据，Android 需要 Veloq 拥有附近设备权限。如果你拒绝，Veloq 在屏幕上时手表仍会跟随。

休息默认是关闭的，要你打开才行。在 **{{label recording.settings}}** 里选一个默认值，或者为某个动作单独设置。休息结束时，你会收到带有下一组的通知，Android 和 iPhone 都有，这样你可以离开屏幕。在 Android 上，通知有时可能会迟到，因为 Veloq 不会申请精确闹钟。

忘了保存？Veloq 替你想到了。你停止的训练会在 {{fact recording.forgottenHours}} 小时后自动保存，或者在你手表自己的副本一到就保存。一个一直开着、{{fact recording.forgottenHours}} 小时内没有勾选任何内容的训练，会在你最后一次操作的时刻被停止，并在那之后 {{fact recording.assumedSaveHours}} 小时自动保存。回顾页显示时，什么都不会自动保存，你在那里输入的名称就是它得到的名称，你在那里选的计划条目就是它所对应的条目，应用关闭时，这一切会在你下次打开时进行。每一次修改都是随改随存的，所以关掉应用不会丢任何东西。

## 杠铃杆和杠铃片

在 **{{label recording.settings}}** 下的 **{{label strength.equipment.title}}** 界面，你可以列出自己有的杠铃杆、杠铃片，以及固定重量的哑铃和壶铃。

{{walk recording-equipment}}

列好之后，专注视图会显示每一侧该放哪些杠铃片。它先用最少的片数，再优先用最重的。凑不出来的重量，会报告下面和上面最接近的那两个。杠铃动作会先推荐杠铃杆，然后才是曲杆。**{{label strength.equipment.share}}** 和 **{{label strength.equipment.import}}** 可以在手机之间转移这套设置。

## 用手表一起录制

一次举铁训练可以同时在这部手机和一块手表上录制。手机上的录制是你在这里做的那次训练，有它的组数、次数和休息。手表的录制是手表自己的文件，带有手表测到的读数，它会通过它所来自的任一已连接数据源到达 Veloq。

当两者同时运行的时间至少达到较短那一个的一半时，Veloq 会把它们合成一次训练，详见[哪个数值胜出](../../sources/advanced/which-figure-wins/)。如果没有合并，你可以自己配对。在这部手机上打开那次举铁训练，选择 **{{label strength.pairWithWatch}}**，然后选中那一天的录制。这时手机上的各组会在这一次训练里取代手表的各组，手机的文件会与手表的文件一起保留。

在这次举铁训练的 **{{label activity.places.title}}** 列表里点 **{{label strength.unpair}}**，会把两者都恢复原样：手机上的举铁训练会根据它自己的文件重新存储，手表的各组也会回来。

手动配对的会在之后的同步中一直保持配对，手动拆开的也一直保持拆开。Veloq 不会自己再把拆开的录制重新配对。

手表跟随的举铁训练，会先等手表的副本经 intervals.icu 到达，再发送手机的文件。副本到达后，就不会再为手机上的举铁训练发送更多内容。如果一天过去仍没有，Veloq 会到 intervals.icu 上查看那一天一次。那里已有同一次训练的举铁记录就保留它，不发送任何内容。否则手机上的举铁训练会作为配对训练的一部分发送，之后每一次也一样，直到手表的副本再次到达。等待期间，该训练的 **{{label activity.places.title}}** 列表会显示“等待手表的副本”。**立即上传** 会跳过等待。没有手表跟随的举铁训练会立即发送。

手表可能持有手机从未收到的一组，比如最后一次按键之后做的那一组。当它的文件里，在手机已有的每一组之后还有已完成的组时，举铁页面会问一次：**{{label strength.watchQuestion.keep}}** 还是 **{{label strength.watchQuestion.add}}**。选添加，会把每一组连同它的时间放进来，次数留空，等你填。你的回答会针对那个文件保存，所以 Veloq 不会再问，即使解除配对再配对也一样。

## 结束

结束时会显示时长、组数、总训练量，如果有的话还有平均心率。给这次训练起个名字。

还没准备好回到已停止的训练？回顾页上的 **{{label strength.recorder.startAnother}}** 会带你到开始页面，从那里开始会先保存已停止的那一个。另一个训练运行之后，就不能再回到旧的那个了，页面会写一行说明原因。

没有勾选任何组就结束的训练不会被保存。它会在开始页面上等一天，作为带着开始时间的一行，其中 **{{label strength.recorder.untickedLog}}** 会打开已填好时长的表单，**{{label strength.recorder.untickedDiscard}}** 会把它移除。之后它就没了。带有心率或勾选了热身组的训练会留在你的录制里，没有你的要求绝不会被移除。

热身组不会进入保存的文件和摘要。如果你在录制设置里保持开启 **力量训练摘要**，每个动作的一行会写进 intervals.icu 上该活动的描述，然后才是你自己的备注。

训练的上传遵循与任何录制相同的规则。见[你的第一次活动](../your-first-activity/)。其余的休息、杠铃片和限制的数字，见[休息和杠铃片](../advanced/rest-and-plates/)。
