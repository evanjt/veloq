---
title: 数据源
description: 你的活动和每日数据从哪里来，以及两个数据源有相同内容时 Veloq 怎么处理。
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq 把你的资料库放在手机上。填充它的东西叫**数据源**：intervals.icu 账号、Garmin 密钥、你导入的活动文件、你在手机上录制的活动、用数据线连接的手表，或者手机自带的健康存储。你可以同时有好几个。

你的数据源列在账号页面的 **{{label sources.title}}** 下，那里的 **{{label feed.emptyLibrary.addSource}}** 可以再添加一个。选择某个数据源会打开它自己的页面。

{{gallery sources-screen held}}

## 各个数据源

- [文件和完整导出](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [用数据线连接的 Garmin 手表](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [移除数据源](removing-a-source/)

## 详细说明

想知道哪个数值胜出，以及每个数据源如何导入它的数据，可以看这里。

- [哪个数值胜出](advanced/which-figure-wins/)，以及各个健康数据源的先后顺序
- [同步是怎么运作的](advanced/how-sync-works/)
- [没有 intervals.icu 时哪些功能能用](advanced/without-intervals-icu/)
