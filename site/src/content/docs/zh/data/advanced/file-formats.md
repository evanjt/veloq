---
title: Veloq 读取和写入的文件
description: 资料库导出的结构，Veloq 怎么区分各种压缩包，GPX 或 FIT 导出里有什么，以及恢复时接受哪些备份文件。
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

这一页是参考。它列出 Veloq 生成的每种文件里有什么，让你或脚本不用应用也能打开它们。封存文件是怎么加密的，见[备份是怎么封存的](../how-backups-are-sealed/)。

## 资料库导出

在 **{{label backup.title}}** 的 **{{label backup.sectionExport}}** 里，用 **{{label backup.exportBackup}}** 生成。它会让你选两种形式之一：

- **{{label backup.exportEncrypted}}**，建议保存的形式：和备份位置里存的是同样的封存对象，装在一个 zip 里。它可以在另一部手机的 Veloq 里打开，也可以在电脑上用恢复密钥打开。
- **{{label backup.exportDecrypted}}**：明文文件。拿到这个 zip 的人都能读你的训练记录。

两种形式里的活动都不会按家的位置设置裁剪，该设置开着时，解密导出的 `library.json` 会写明这一点。资料库里的每一项活动都会列出，包括来自 Health Connect 或 Apple Health 的，除非导出时按日期或运动做了筛选。

### 解密的

```text
library.json                       the index: format, schema version, options and the activities
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the activity's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for an activity that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same activity, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

索引是最后写入的条目，所以它列出的就是压缩包里实际有的东西。没有采样的活动没有 FIT 文件。派生表、身份表和设备表都不会导出，所以已连接电脑的私钥绝不会出现在文件里。哪个表放在哪里，是从引擎自己的表声明读出来的，这里不列。

### 加密的

一个 zip，里面的条目都是存储的，没有压缩。它包含封存的记录、每个月活动各一个封存文件、封存的月份列表，以及健康数据和活动文件。里面没有 `library.json`，什么都读不了，要生成它需要恢复密钥。

### Veloq 怎么区分它们

Veloq 看的是 zip 的内容列表，从不看文件名：

| 列表里有 | 它是 |
|---|---|
| `library.json` | 解密的资料库导出 |
| 一个以 `.sealed` 结尾的条目 | 加密的资料库导出 |
| 恰好一个条目，`record.json` | 记录备份 |
| 一个以 `VQSEALED` 开头的单独文件，不是 zip | 封存的记录 |
| 其他任何情况 | 录制文件，由文件导入读取 |

一项活动是按导出时用的键存储的，所以同一个压缩包导入两次，第二次什么都不会存。文件里如果有没人声明过的行，不会写入任何东西：只会读回引擎点名的那些表。

## 一项活动、路线或路段

每个页面都有导出。活动可以导出 GPX 和 FIT，路线或路段可以导出 GPX 和 FIT 路线文件。力量训练还可以导出 JSON 和 CSV。

- **GPX** 是 GPX 1.1。经纬度保留六位小数，有海拔数据的地方会写入海拔。每个点本身不带时间。活动的开始时间在文件的元数据里，导出的时间在它的描述里。
- 活动的 **FIT**：如果 Veloq 存着一份通过了校验的原始文件，而且家的位置裁剪没有截掉轨迹，就用这份原始文件，但会去掉描述你或你手表的消息：用户资料、区间和设置。序列号和传感器编号会被抹掉。记录、圈、总结和开发者字段保持原样。否则就从存储的行重新生成。完整保留所有消息的原始文件，在解密和加密的资料库导出里。

保留的原始文件不包含你在 Veloq 里做的修改，比如新的名称或不同的运动。导出页上的 FIT 一行会在你分享之前说明你会得到哪个文件。
- 路线或路段的 **FIT 路线**包含线路，带一个起点和一个终点。

在 iPhone 上，文件会交给分享面板。在 Android 上，你可以选择分享或保存到设备。

## 恢复时接受的备份文件

| 扩展名 | 它是什么 | 靠开头的字节识别 |
|---|---|---|
| `.sealed` | 封存的记录，当前的备份 | 字母 `VQSEALED` |
| `.zip` | 上一个版本的明文记录备份，仍然能读 | zip 头 |
| `.veloq` | 最早的备份，一个 JSON 设置文件 | 一个 `{` |
| `.veloqdb` | 数据库的副本，恢复时会转换 | SQLite 头 |

单独恢复一个文件，带回来的是名称、路段和设置。活动来自它旁边的那些文件，所以要先在 **{{label backup.sectionDestinations}}** 下设置它所在的备份位置，再通过 **{{label backup.history}}** 恢复它，才能把活动找回来。

`.veloqdb` 文件是数据库的副本，恢复时不包含其中的活动。连着 intervals.icu 时，活动会从那里重新下载，所以在它们回来之前请保留这个文件。没有 intervals.icu 的话，活动根本不会导入，恢复时会告诉你。

## 通过连接生成的批量文件

引擎还能生成：每项活动一个 GPX 文件的 zip，每项活动一个 FIT 文件的 zip，以及每项活动一行的单个 CSV。应用的导出页只提供上面两种形式，不提供这些。GPX 和 FIT 的 zip 会像单项导出一样应用家的位置裁剪。
