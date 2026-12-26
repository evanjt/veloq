---
title: Garmin
description: 用你在 Garmin Connect 里生成的密钥读取你的 Garmin 活动和健康数据，可以单独用，也可以与 intervals.icu 并用。
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

有些 Garmin 活动从未到达 intervals.icu，有些到了却不带数据。Garmin 密钥可以让 Veloq 直接从 Garmin 读取它们。它会带回你从第一次起的每一次活动，以及你的健康数据。

## 生成密钥

你在 Garmin Connect 里生成密钥。Veloq 的 Garmin 面板有指向那个页面的链接，接收你粘贴的密钥，并立刻告诉你 Garmin 是否接受了它，是否完整复制了，以及它能否读取你的活动。密钥留在手机上，只会发给 Garmin。请在 Garmin 的条款范围内使用。

## 单独使用，或与 intervals.icu 并用

它不需要 intervals.icu 账号。如果你同时用 intervals.icu 登录，密钥会加在它旁边，绝不会取代它，所以 intervals.icu 的提醒和日历都还在。intervals.icu 没有的活动会保留在你的资料库里，也显示在你的列表中，但不会改变体能数值。如果两边在相同的日子都有活动，但几乎没有一个能匹配上，数据源列表会警告你，每次活动可能会显示两次。

## 何时更新

Garmin 不发推送。Veloq 会在打开应用和刷新时拉取，也会在后台拉取，所以今天早上的活动在你打开应用时就在那里，而不是在它结束的那一秒。第一次拉取会一个月一个月地往回走，可能要花一会儿。你可以在它页面的“后台任务”下暂停它，“继续”会从已经到达的那个月接着走。暂停会一直保持到你解除，刷新不会解除它。“取消本次运行”会结束正在进行的这一轮，而不会暂停。如果 Garmin 拒绝了密钥，页面会提供“打开 Garmin 页面”，你可以在那里替换它。详细说明见[同步是怎么运作的](../advanced/how-sync-works/)。

## 移除它

移除 Garmin 会从手机上删除密钥，并保留它带来的每一次活动。你需要新的密钥才能重新连接，旧密钥在 Garmin 那边会一直有效，直到你在那里删除它。你在 Garmin 上删除的活动不会从 Veloq 里移除。见[移除数据源](../removing-a-source/)。
