---
title: 哪个数值胜出
description: 两个数据源有同一项活动，或者同一天的睡眠、体重或心率时，会发生什么。
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

不管活动怎么到来，资料库里每项活动只存一次，除非某个数据源给了它自己的活动名。每一天的数值也只存一次，不管有多少数据源报告它。这一页说明 Veloq 怎么判断哪个是哪个，以及什么情况下会保持成两个。

## 一项活动，几个数据源

一项活动可以来自 intervals.icu、Garmin 密钥、文件，以及这部手机上的录制。其中任何一个送来的活动在存下之前，Veloq 都会先问资料库里是不是已经有了。

{{diagram ride-from-several-sources}}

除了数据源给自己活动的引用之外，还有两件事能决定这个问题：

- 设备写的文件带着设备的序列号和文件的创建时间。如果存着的某项活动有同样的一对，它们就是同一项活动。码表自己的文件和它的副本就是这样碰到一起的。
- 否则就看开始时间和运动。两个开始时间相差在 {{fact rides.sameStartSeconds}} 秒以内，算作同一个。说不出运动的文件会匹配任何运动，但会先试精确运动的匹配。对于这部手机录制的力量训练，接着会试它运行的时间，下一节会说。

不止一项存着的活动对得上时，Veloq 什么都不关联，把这项活动存成它自己的一行。

加入某一行的活动会记下这个数据源也有它。如果这个数据源之后不再提供这项活动，这条记录会标为已消失，活动留着。

## 力量训练，按运行的时间匹配

手表和手机对同一次力量训练的录制，常常相隔几分钟才开始，因为第二个是在第一个之后才开始的。所以当其中一边是这部手机录制的力量训练时，Veloq 先试开始时间的规则，找不到行时再试这一条：两次力量训练同时运行的时间至少是较短那次的一半，就是同一次训练。

这条规则涵盖力量训练，以及没有轨迹、属于力量一类的任何锻炼。它不涵盖耐力训练，因为两次训练可以重叠却不是同一次，所以它们只用开始时间的规则。和开始时间的规则一样，不止一项存着的力量训练对得上时，什么都不关联。

Veloq 没替你找到的配对，可以在力量训练的页面上手动做。步骤见[力量训练](../../../recording/strength-workouts/)那一页。

## 什么会保持成两个

Garmin 和 intervals.icu 各自只给一项活动起一次名。所以当某一行已经有来自其中一个的活动时，来自同一数据源的第二项活动就是另一项活动，保持为它自己的一行。文件、手机录制和健康数据里的一次锻炼并不只给活动起一次名，所以同一项活动的两个文件共用一行。

手机自己把力量训练上传到 intervals.icu，那就是这次力量训练的副本，不是手表那份副本旁边的第二次训练。运动员从配对里拆开的手机录制，Veloq 不会再从任何一边匹配它，直到运动员手动把它配上。

## 哪个数据源给了哪一部分

一项活动不是单独的一件东西。这一行会为每个部分记着是哪个数据源给的：存下的点、采样序列（心率、功率等）、圈、算出来的数值、每个区间的用时、intervals.icu 给出的数值，以及训练动作的组。一个部分带着最后写入它的数据源。同一个数据源再次写入时，什么都不变。

加入某一行的数据源会把自己的引用加进去。它给出的部分会盖上这个数据源的标记，它没给的部分仍然留着原来给它的数据源。

## 一天，几个数据源

一天的健康数据可以有来自 intervals.icu、Garmin、Health Connect、Apple Health 和导入文件的数值。这一天显示每一**组**数值，都取自同一个数据源：

| 组 | 按这个顺序尝试 |
|---|---|
| 体能、疲劳、增长率和 eFTP | 只有 {{label sources.kind.intervals}}，没有它就留空 |
| HRV、静息心率、睡眠、步数、VO2 max、体重、体脂 | {{label sources.kind.intervals}}、{{label sources.kind.garmin}}、{{label sources.kind.healthConnect}}、{{label sources.kind.appleHealth}}、{{label sources.kind.files}} |
| 酸痛、疲劳、压力、心情、动力 | 只有 {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

导入的文件排在最后，因为没有任何东西会刷新它们。账号导出会带着你以前的日子，来自它的汇总，以及手表自己的睡眠、HRV、监测和体重文件，同一天两边都有时，仍然是实时的数据源优先。

列表里第一个有这一组任何数值的数据源，给出整组。所以睡眠时长和睡眠评分绝不会来自不同的数据源，HRV 也保留它所在那一行的测量方法。

## 更改顺序

连着两个或更多数据源时，账号页会列出它们，并显示 **{{label sources.wellnessOrder.title}}**。{{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

你设置的顺序适用于这个连接器提供的每一组。你没列进去的连接器，会按默认顺序排在列出的那些后面。把 **{{label sources.wellnessOrder.useFrom}}** 设成某一个连接器，对测量出的数值管得更严：HRV、静息心率、睡眠、步数、VO2 max、体重和体脂就只取自那个连接器的行，它没有数据的那天不显示任何数值。体能、疲劳、增长率、eFTP 和感受评分不会变。其他数据源里的数值是隐藏，不是删除。

更改顺序会更新每一天的健康数据，应用会在更新期间告诉你。
