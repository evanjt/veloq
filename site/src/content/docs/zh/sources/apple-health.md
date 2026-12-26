---
title: Apple Health
description: 在 iPhone 上从 Apple Health 导入训练，如果你愿意，还可以导入健康数据。
sidebar:
  order: 4
translatedFrom: 0c90fa1fb0e31cb62a27f20948f328ce1c0b1476
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

在 iPhone 上，Apple Health 是一个独立的数据源。它存着你手表和其他应用里的训练，Veloq 会把它们连同路线、心率、功率、踏频、速度和距离一起读入资料库。

## 添加它

在你的账号页面的 **{{label sources.title}}** 列表里，用 **{{label feed.emptyLibrary.addSource}}** 添加 Apple Health。Veloq 会先问你，然后才去问手机：你的 Apple Health 数据的加密副本可以发到你选的备份存储里，没有你的备份密钥，那里的任何内容都读不出来。接着手机会问你要共享哪几类数据。你可以少允许一些，Veloq 只会读你允许的内容。

{{gallery sources-screen held}}

## 健康数据是第二个开关

训练随数据源一起来。健康数据，也就是静息心率、HRV、睡眠、体重和步数，是数据源页面上的一个开关，因为很多人已经从 Garmin 或 intervals.icu 得到了这些。打开后，Apple Health 就成为某一天的健康数据可以取值的来源之一，排在 intervals.icu、Garmin 和 Health Connect 之后。顺序见[哪个数值胜出](../advanced/which-figure-wins/)。

## 删除一次训练

Veloq 只读取，不会往回写任何东西。如果你在健康应用里删除一次训练，它也会从 Veloq 里消失，除非你已经在它上面添加过内容。移除数据源就不一样了：所有训练都会保留。

见[移除数据源](../removing-a-source/)。
