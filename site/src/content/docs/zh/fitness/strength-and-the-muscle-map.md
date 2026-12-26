---
title: 力量与肌肉图
description: 力量标签页显示什么，如何读肌肉图、平衡和进步，以及如何修正手表记错的一组动作。
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

在 **{{label insights.title}}** 之下，**{{label insights.strength}}** 标签页把你的每一组动作变成一幅图，告诉你训练量都去了哪里。你的资料库里有力量训练之后，它才会出现。

{{walk insights-strength}}

选一个时段，从一周到六个月。组数来自力量活动的文件（比如手表的），或者来自你在 Veloq 里录制的训练。只有正式组才算数。休息、热身和放松都不算。

## 肌肉图

一个身体，正面和背面，按 15 个肌群各自完成的训练量着色。颜色越深，训练量越多。深浅是相对于这个时段里你练得最多的那块肌肉来定的，所以这幅图显示的是训练量去了哪里，而不是够不够。

点一块肌肉，或者按住在图上拖动来读它，并看看是哪些动作练到了它。

一个动作练到哪些肌肉，是 Veloq 自己按动作类型建的表。比如，后蹲会被算作股四头肌动作。它是参考，不是扫描。画出来的身体跟随你个人资料里的性别。

## 加权的组数

一组动作对它主要练的肌肉按整组计，对每块辅助肌肉按半组计。卧推算作一组胸，外加肱三头肌和肩部各半组。次数和训练量也同样减半，所以一个动作绝不会被算两次。

## 平衡

**{{label insights.strengthBalance.volumeSplit}}** 把一对肌肉的一边与另一边相比：股四头肌对腘绳肌，胸对上背，肱二头肌对肱三头肌。它告诉你训练量有多偏：接近、值得留意、相差很大，或者 **{{label insights.strengthBalance.oneSided}}**。它从不说哪一边更好。如果某一对两边几乎没有组数，就不予判断，免得被噪声误导。

## 进步

不管你选了哪个时段，进步看的都是最近四周。它把最近两周的平均值与之前两周相比。变化达到百分之 15 或更多，就显示为上升或下降。

## 单个动作

点一个动作，可以看到你的最佳一组、估算的一次最大重量、最佳训练量、一次最大重量随时间的变化，以及每一次训练。一次最大重量是根据一到十次的组估算的，所以做了二十次的组不会计入。

## 手表记错了

打开活动，再打开 **{{label activityDetail.tabs.exercises}}**。选中被错误命名的那些组，点 **{{label strength.changeExercise}}**，选择正确的动作。**{{label strength.revertCorrection}}** 可以把它改回去。

在 Veloq 里录制、同时手表也在一起记录的力量训练中，如果某一组的次数或重量与手表文件里的不同，这一组下方会显示手表的数字。点它们就会采用。在你点之前，这一组保留你记录的内容。

## 器械

如果你在 Veloq 里录制力量训练，**{{label strength.equipment.title}}**（在“录制”的力量设置里）可以填入你的杠铃杆、杠铃片和固定重量。录制时，Veloq 就会告诉你杆子每一侧该放什么。

## 细节

计算见[力量数据](../advanced/strength-figures/)，“洞察”里的卡片见[洞察标签页](../insights/)。
