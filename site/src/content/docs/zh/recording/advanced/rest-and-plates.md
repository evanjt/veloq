---
title: 休息与杠铃片
description: 力量训练实时记录里休息时间是怎么选定和计时的，忘了结束的训练是怎么发现的，以及 Veloq 怎么为一个重量选杠铃片。
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

这一页讲力量训练实时记录里两样东西背后的数字：组间休息，和杠上的杠铃片。

## 休息

### 设置休息

休息在你设置之前是 **关闭** 的。对一个动作，或一组动作，菜单提供 {{fact recording.restPresetsSeconds}} 秒，其中 0 表示关闭。不在列表里的已存值，会被加进列表。休息进行中，你可以按 15 秒一步来调整。 <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

默认休息放在 **{{label recording.settings}}**，**{{label strength.equipment.group}}** 下，在你添加每个动作时分配给它。

### 从旧训练读取休息

当你从之前的一次训练开始时，Veloq 会根据能看到的组间空档，算出你当时休息了多久。它取 **中位数**，四舍五入到 {{fact recording.inferredRestStepSeconds}} 秒的步长，并限制在 {{fact recording.inferredRestSeconds.min}} 到 {{fact recording.inferredRestSeconds.max}} 秒之间。如果没有可读的空档，就不设休息。

两个轮流做的动作，如果它们之间的休息中位数不到 {{fact recording.supersetRestSeconds}} 秒，会作为 **超级组** 回来，而不是两个单独的动作。

### 分组的动作

超级组或循环里的动作，一组一组地轮流做。休息等到这一轮结束，而不是在组内的动作之间。

### 忘了结束的训练

如果从开始、最后一次勾选的组、休息开始这三者中最晚的那一个算起，过了 {{fact recording.forgottenHours}} 小时，Veloq 会在那个最晚的时刻停止训练，这样一个一直开着的训练就不会录下一整天。它会在那个时刻之后 {{fact recording.assumedSaveHours}} 小时自动保存，但在它的回顾页显示时绝不会保存。

### 休息提醒

休息结束是一条普通的定时通知，标题是 **{{label strength.nowBar.restOver}}**，用系统默认的声音。应用还活着时，由一个计时器自己弹出提醒，代替定时的那一条。这需要允许通知。下一组开始时，以及这个动作结束、保存或丢弃时，提醒会撤掉。

定时通知具体在哪一刻送达由系统决定，Android 可能会晚一点。Veloq 只在模拟器上测量过，没有在手机上测过，所以请把这个提醒当作提示，而不是秒表。

## 杠铃片

你在 **{{label recording.settings}}**，**{{label strength.equipment.group}}**，**{{label strength.equipment.title}}** 里列出自己有的东西：你的 **{{label strength.equipment.bars}}**、你的 **{{label strength.equipment.plates}}** 和你的 **{{label strength.equipment.fixed}}**。聚焦视图随后会画出杠两侧各自的杠铃片。

### 步长

点一下重量，会按一步移动：哑铃和壶铃是 2 公斤，其他是 2.5 公斤，用磅的话是 5 磅。次数一步是 1，保持一步是 5 秒。 <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### 一个重量是怎么凑出来的

Veloq 按这个顺序选择：

{{diagram plates-are-chosen}}

1. **固定重量的器械。** 如果你有正好是这个重量的哑铃或壶铃，就直接用它，不配杠铃片。双手哑铃动作需要两个，单侧或壶铃动作需要一个。
2. **这个动作对应类型的杠。** 杠铃动作先用你的杠铃，从最轻的开始，只有没有杠铃能凑出这个重量时才用你的 EZ 杠。以 EZ 杠命名的动作则相反。哑铃动作用哑铃握柄。聚焦视图会写出杠的名称和它的重量。
3. **杠铃片最少。** 在同一个杠上凑出同样重量的各种办法里，选杠铃片最少的，在这些里面，再选较重的杠铃片离杠最近的。

杠铃片是按同时装载的每一侧来数的。两只哑铃有两个握柄、四个侧面，所以你有四片的杠铃片，是每侧一片，而一对杠铃片是单根杠每侧一片。

重量以整微克来比较，容差是 {{fact recording.plateToleranceGrams}} 克。这个范围足够宽，让用磅输入再换算过来的重量，能落在凑出它的杠铃片上，又足够窄，不会把一种真实的杠铃片误认成另一种。

### 凑不出来的重量

如果你的器械凑不出这个重量，Veloq 不会四舍五入。聚焦视图会这样说，并给出你的杠铃片能凑出的、比它低的最近重量和比它高的最近重量，如果只有一侧存在，就只给那一个。

在 **{{label strength.equipment.title}}** 下，你还可以 **{{label strength.equipment.share}}** 你的配置、**{{label strength.equipment.import}}** 一份配置，以及 **{{label strength.equipment.clear}}**。导入会替换你现有的配置。
