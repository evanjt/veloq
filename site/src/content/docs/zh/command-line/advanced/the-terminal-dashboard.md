---
title: 终端仪表盘
description: veloq dash 的十二个标签页，它的按键，它多久问一次手机，以及手机不在时它用的加密副本。
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---

`veloq dash` 在终端里盯着你的资料库。它只保持一条通往手机的关联，把手机的回答画出来。它只读取，从不修改任何内容，所以只申请读取权限。

## 标签页

每个标签页都有一个键可以打开，Tab 键和方向键可以在它们之间切换。

| 按键 | 标签页 | 它自己的按键 |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Enter 打开，Space 标记（最多十个），`f` 运动类型，`s` 排序，`/` 搜索 |
| `3` | Fitness | `[` 和 `]` 选择 42、90、180 或 365 天 |
| `4` | Insights | |
| `5` | Records | `[` 和 `]` 选择 42、90 或 365 天，或全部 |
| `6` | Sections | `v` 在路段和路线之间切换，`s` 排序，`/` 搜索，Enter 打开 |
| `7` | Calendar | `[` 和 `]` 前后移动四周 |
| `8` | Zones | `[` 和 `]` 选择 7、28、90 或 365 天，`s` 运动类型 |
| `9` | Curves | `[` 和 `]` 把 42、90 或 365 天与之前的同样时长对比，`s` 曲线 |
| `0` | Strength | `[` 和 `]` 选择 28、90 或 365 天 |
| `-` | Compare | `a` 坐标轴，上下键选择一个数据系列，`x` 清除标记 |
| `=` | Library | |

在每个标签页上，`j` 和 `k`、Page Up、Page Down、Home 和 End 用来移动，`r` 重新读取，`c` 重新连接，`m` 把鼠标还给终端，`q` 退出。点击有效，右键相当于 Escape。`--no-mouse` 从一开始就把鼠标留给终端，这样可以选中文字。

## 数据怎么画

每个数据按它的类型来画：持续累积的内容用填充区域，合计用柱状图，路段尝试的最佳成绩用点加星标，叠在引擎的趋势带上，曲线和对比用细线。渐变需要支持 24 位色的终端。设置 `NO_COLOR` 可以关闭颜色。

## 向手机询问

仪表盘大约每 2 秒向手机询问一次变化，大约每 10 秒询问一次实时记录。<!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> 手机必须保持打开才能回答。读取也可以由手机的短暂唤醒来回答，[关联页面](../../../connect/advanced/what-the-link-sends/)里有说明。

## 它保留的副本

仪表盘打开过的内容，会加密保存在关联文件旁边的 `pairing.json.copy` 里，最多 {{fact dash.copyAnswers}} 条回答，手机不在时就用它来绘制。超过这个数量后，最早读取的回答会被丢弃。

加密用的密钥由旁边的关联文件算出来。它能保护没带关联文件、被单独复制走的文件夹，但保护不了被别人以你的身份使用的电脑。`--no-copy` 不保留任何副本，并删除已有的副本。
