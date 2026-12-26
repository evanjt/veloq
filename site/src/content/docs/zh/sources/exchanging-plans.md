---
title: 与 intervals.icu 交换计划
description: Veloq 从你的 intervals.icu 日历收到什么，你能在那里改什么，发送什么，什么留在 Veloq 里，以及会丢失什么。
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

intervals.icu 账号有一个日历。Veloq 会读取它的全部内容，保存在手机上，并显示在你自己的计划旁边。把你自己的条目发到那个日历，是另外一步，它默认关闭，在你打开之前，没有任何东西会为了这个日历离开手机。

## 会收到什么

日历上的每一个事件都会收到，不论哪一类，而且整个保留。例行同步会完整读取往前 {{fact sync.calendarDaysBack}} 天和往后 {{fact sync.calendarDaysOn}} 天。每天还会读取一次整个日历的索引，所以任何一年里的事件都会保存下来。从 intervals.icu 上消失的事件，不再显示在将来的日子里，Veloq 仍保留它的内容。在有活动的过去某一天，它仍然会显示，标记为 **{{label activity.places.status.goneUndated}}**。

不论开关打开还是关闭，接收都一样，而且不会往 intervals.icu 写入任何东西。

## 每一类变成什么

| 在 intervals.icu 上 | 在 Veloq 里 | 能在这里修改 | 从 Veloq 发送 |
|---|---|---|---|
| 训练 | 训练条目 | 能 | 会 |
| A、B 或 C 级比赛 | 比赛，带着它的字母 | 能，字母也能改 | 会 |
| 备注 | 它那几天的备注，或者这一周的备注 | 文字和日期 | 会 |
| 假期 | 跨越那几天的休假 | 文字和日期 | 会 |
| 生病、受伤 | 标记为生病或受伤，锁定 | 不能 | 永不 |
| 目标 | 放在计划和完成旁边 | 不能 | 永不 |
| 赛季开始、训练计划 | 标记，以及计划名称显示在它的各周上 | 不能 | 永不 |
| 体能和阈值设置 | 当天的一行字 | 不能 | 永不 |
| 其他任何类别 | 它的名称和日期 | 不能 | 永不 |

标为“永不”的类别按收到时的样子保存，不会因为发送而被改动。Veloq 不认识的内容会保留，但不显示。

## 收到的事件上你能改什么

在收到的事件上，**{{label weekPlan.standInMove}}**、**{{label weekPlan.standInChange}}** 和 **{{label weekPlan.standInHide}}** 只改动 Veloq。原件会保留，**{{label weekPlan.standInOriginal}}** 会把它放回来。这些选择存在手机上，也在你的备份里。

开关打开时，对收到的事件所做的修改也可以发到 intervals.icu。只发送你改过的字段，而且只限 intervals.icu 允许你修改的地方：

| 事件 | 移动 | 名称 | 文字、步骤、时间 | 删除 |
|---|---|---|---|---|
| 由 Veloq 创建 | 能 | 能 | 能 | 能 |
| 你自己在 intervals.icu 上创建 | 能 | 能 | 能 | 先询问 |
| 由别人创建，未锁定 | 能 | 先询问 | 先询问 | 先询问 |
| 在那边已锁定 | 不能 | 不能 | 不能 | 不能 |
| 目标、赛季、训练计划、设置、生病或受伤 | 不能 | 不能 | 不能 | 不能 |

不允许发送的地方，修改会留在 Veloq 里，当天的面板会说明原因，比如 **{{label planExchange.line.locked}}**。

在 intervals.icu 上删除一个收到的事件，会先询问，并说明那边无法把它放回去。删除会在点击 {{fact plan.exchangeUndoSeconds}} 秒后发送，在那之前都可以撤销。如果在发送之后才撤销，条目会回到 Veloq，并作为一个新事件再次发到 intervals.icu。

## 什么会留在 Veloq 里

- 你标记为只在 Veloq 里的条目。
- 目标，以及还没有结束日期的休假。
- 没有指定日期的条目。
- 打开开关时没有勾选的过去条目。
- 开关关闭期间你在 Veloq 里改过的任何内容，直到你勾选它，或者从它当天的面板发送它。
- intervals.icu 不接受的、对收到事件的修改或配对。

## 打开它

开关是 **{{label planReminder.pageTitle}}** 里 **{{label planExchange.group}}** 分组中的 **{{label planExchange.switch}}**，只有在有 intervals.icu 账号时才会出现。

{{walk settings-plan-exchange}}

打开它会出现一个列表，标题是 **{{label planExchange.listTitle}}**。里面是每一个在 intervals.icu 上还没有事件的条目，每个都带一个复选框。过去的条目、开关关闭期间改过的条目，以及今天之前做的配对，各自折叠在一行下面，不勾选。已经在 intervals.icu 上的条目，比如恢复之后的那些，会与它的事件关联并比较，统计在一行字里。

每个条目发送的是日期、运动、文字、时间、距离、步骤和备注。在 intervals.icu 上能看到那个日历的任何人都能看到它们。一天最多发 {{fact plan.exchangeDayLimit}} 个条目。超出的会被拒绝，原因写在条目上。

### 两项权限

**{{label planExchange.continue}}** 会打开 intervals.icu 上的一个页面，一起请求两项权限。

| 权限 | 用来做什么 | 如果拒绝 |
|---|---|---|
| 写入日历 | 发送你的条目和修改 | 开关保持关闭，有一行字说明原因。什么也不会发送 |
| 写入活动 | 发送配对，即哪次活动对应哪个条目 | 条目照样发送。配对留在 Veloq 里，**{{label planExchange.allow}}** 会再次请求 |

登录只请求读取权限。个人 API 密钥已经同时拥有这两项，不会显示这个页面。登录请求的权限绝不会少于手机已经拥有的。

## 配对

配对是你自己的声明：某次活动对应了某个条目。只有当条目在 intervals.icu 上、活动也在那里时，配对才会发送。在打开开关之前做的配对，或者恢复回来的配对，只有你在列表里勾选了才会发送。intervals.icu 上已经设成不同配对的，绝不会被替换。你在 Veloq 里移除的配对，不会在 intervals.icu 上移除，在 Veloq 里也一直保持移除。

## 两边都改了的时候

- 不同的字段会合并。intervals.icu 上对你没碰过的字段所做的修改会被拉进来，你改过的字段会被发出去。
- 过去的、已配对的或已锁定的条目，绝不会被一次同步改动。它当天的面板会说明它在 intervals.icu 上改了，并提供 **{{label planExchange.useTheirs}}**。
- 两边改了同一个字段时，Veloq 发送你的，并保留他们的。当天的面板会把两者都显示出来，由 **{{label planExchange.useTheirs}}** 或 **{{label planExchange.keepMine}}** 来决定。
- 无法逐字节地重新拆分成备注和步骤的文字，绝不会被重建。它们会整段保留。
- intervals.icu 自己计算的字段，比如由计时步骤算出的时间，Veloq 不发送，也不拉回来。

## 当事件从 intervals.icu 消失时

事件在那边被删除的条目，在 Veloq 里保留它的位置，并显示 **{{label planExchange.line.removedThere}}**。除非你选 **{{label planExchange.sendAgain}}**，否则不会再次发送。一次同步中发现超过 {{fact plan.exchangeBrake}} 个事件消失时，这次同步会为它们停下。什么也不会应用，通知面板里会有一条询问你。你自己做的删除单独计算，绝不会被停下。

## 关掉它

关掉开关会停止所有发送。Veloq 会问你怎么处理它已经发出去的内容：

- **留在那里。** 事件留在 intervals.icu 上。每个关联都闲置下来，所以再次打开开关时，会把它们关联起来并比较，不会重复发送任何东西。
- **移除 Veloq 添加的那些。** Veloq 按 id 删除那些事件，别的一概不动，然后关闭。在别处创建的事件绝不会被碰。状态行会倒数还剩多少要移除。无论选哪一种，每个条目都留在 Veloq 里。

## 恢复之后

恢复之后、在新的资料库里，以及换了另一个账号时，开关都是关闭的。它写明它发往的账号，而备份并不是一个账号。关联回来时处于未确认、未询问的状态，所以恢复后的第一次同步什么也不发送，也不改动任何事件。再次打开开关，选择要发送哪些。

## 会丢失什么

| 条目 | 在 intervals.icu 上 |
|---|---|
| 以每分钟心跳数为目标的步骤 | 存有阈值心率时变成阈值心率的百分比，否则这一步不带目标 |
| intervals.icu 读不懂的单位写的目标 | 这一步不带它 |
| 等待按键的步骤 | 文字 |
| 力量训练 | 它的组数写成文字。在 Veloq 里仍然是组 |
| 比赛的目标时间 | 描述里的一行 |
| 写在计时步骤旁边的时间，或者写在计时步骤旁边的距离 | 不发送。intervals.icu 会根据步骤算出来 |
| 读起来像一个步骤的备注行 | 前面加上项目符号发送，所以它仍然是文字 |

在 Veloq 里什么也不会丢失。条目保留每一个字段，它当天的面板会写明哪些没有传过去。

## 开关关闭时唯一会发送的东西

从收到的训练开始的录制，会在上传时带上那个训练的编号，好让 intervals.icu 把两者配对。这是唯一的写入，不需要新的权限，在 0.4.1 里也是一样。

关于什么会离开手机，[隐私政策](/privacy/)说的也是同样的内容。关于条目本身，见[计划页面](../../fitness/the-plan-screen/)。
