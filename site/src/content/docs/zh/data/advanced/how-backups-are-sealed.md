---
title: 备份是怎么封存的
description: 封存的备份文件由什么组成，哪些密钥能打开它，什么时候写一份副本，以及各个备份位置把旧副本留多久。
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

备份在离开手机之前就已经封存了。这一页说明这是什么意思，好让你自己判断，也说明 Veloq 怎么处理这些副本。

你在 **{{label backup.title}}** 里打开备份、选择存放位置并保管恢复密钥，它在设置的 {{label settings.groupKeeps}} 下。

{{walk settings-backup}}

## 两把密钥，一个数据密钥

每一份备份都用一个随机的**数据密钥**加密，这个密钥是为你的资料库一次生成的。数据密钥从不裸存，它是被包起来存的，也就是用另一把密钥加密，一份备份里可以有两层包装：

| 包装 | 由谁打开 | 用什么做成 |
|---|---|---|
| 恢复 | 你输入或粘贴的恢复密钥 | Argon2id，再 AES-256-GCM |
| 平台 | 你手机自己的账号替你保管的一把随机密钥 | HKDF-SHA256，再 AES-256-GCM |

平台密钥在 iPhone 上存在 iCloud 钥匙串里，在支持端到端加密备份的 Android 上存在 Google 的 Block Store 里。有了它，登录同一个账号的新手机上恢复时就不用输入任何东西。Veloq 会先悄悄试一下，打不开文件时才向你要恢复密钥。它不能在电脑上使用，电脑上只有恢复密钥能用。

更改恢复密钥会生成一个全新的数据密钥，所以旧的恢复密钥从此打不开任何新封存的东西。所有内容都会用新密钥重新加密，并重新发送到每个备份位置。用旧密钥做的文件仍然需要旧密钥。

### 恢复密钥

它是 16 个随机字节，显示为 26 个字母和数字（A 到 Z 和 2 到 7），每四个一组，最后一组两个。你把它输回去时，空格、连字符和大小写都会被忽略。手机自己的锁确认是你本人之后才会显示它，方式是 Face ID、Touch ID、指纹或手机的 PIN，前提是手机设了锁。**{{label backup.recoveryKeyChange}}** 会生成一把新的。

在密钥保存之前，不会写入或发送任何备份，所以备份绝不会封存在一把你找不回的密钥下面。开着自动备份却没保存密钥的手机，会一直显示 **{{label backup.pausedForKey}}**，直到你保存它。

| 你有 | 结果 |
|---|---|
| 恢复密钥和一份备份 | 能在任何手机上恢复，或者在电脑上打开 |
| 一部还能用的旧手机 | 在那里更改恢复密钥，再备份一次 |
| 没有恢复密钥 | 恢复包装打不开它。没有人保管备用的 |

没有恢复密钥时，能不能通过平台密钥恢复，这一页没有在真机上试过，所以这里不作承诺。

## 文件

封存文件的布局是：

| 部分 | 大小 | 内容 |
|---|---|---|
| 魔数 | 8 字节 | 字母 `VQSEALED` |
| 格式版本 | 2 字节 | 1 |
| 头长度 | 4 字节 | 小端序，最多 64 KiB |
| 头 | 按它写的长度 | JSON：种类、密钥派生设置、密码算法、密钥 id、各层包装，以及载荷的 nonce 和编码 |
| 正文 | 其余部分 | 载荷，用 AES-256-GCM 加密 |

整个头和正文一起认证，所以改动头里的任何一个字段，文件都会在读出任何一个字节之前失败。密钥派生要求 {{fact seal.memoryMiB}} MiB 内存、{{fact seal.passes}} 轮、{{fact seal.lanes}} 条通道。读取方会拒绝要求超过 {{fact seal.mostMemoryMiB}} MiB、{{fact seal.mostPasses}} 轮或 {{fact seal.mostLanes}} 条通道的头，因为头是在检查其中任何内容之前就读入的。正文里装的东西在字节层面的布局，见 [Veloq 读取和写入的文件](../file-formats/)。

### 五种文件

| 种类 | 内容 | 带不带包装 |
|---|---|---|
| 记录 | 你的名称、路段和设置 | 带 |
| 一个月的活动 | 一个日历月的活动 | 不带 |
| 月份列表 | 一个备份位置里有哪些月份 | 不带 |
| 健康数据 | 睡眠、静息心率、HRV 和体重的行，以及你的姓名、性别和出生日期 | 不带 |
| 活动 | 你录制的力量训练 | 不带 |

只有记录带着包装。另外四种用同一个数据密钥加密，并用它的 id 指明是哪把密钥，所以一个备份位置里只有一份包装，而不是每个文件一份。这样的后果是记录必须和活动放在一起：单独一个月的活动是打不开的。

文件名也遵循同样的规律。记录是 `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`。其他的带着密钥 id，用小写字母和数字写出：一个月是 `veloq-pack-<key id>-YYYY-MM.sealed`，列表是 `veloq-packs-<key id>.manifest.sealed`，另外还有 `veloq-wellness-<key id>.sealed` 和 `veloq-activity-<key id>.sealed`。

## 备份里有什么

你在 **{{label backup.sectionDestinations}}** 的 **{{label backup.sectionWhat}}** 里选三个范围：

| 范围 | 内容 | Android | iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | 路段名称和修改，设置 | 总是 | 总是 |
| {{label backup.scopeActivity}} | 活动文件、数据流，以及由它们算出的数值 | 开 | 关，手机已经发送过活动的除外 |
| {{label backup.scopeWellness}} | 睡眠、静息心率、HRV、体重 | 开 | 关 |

这些是你选择之前的默认值。任何备份里都绝不会有：凭据和密钥，Garmin 的选择，上传授权，每个健康数据源读到了哪里，“新功能”和支持卡片的状态，上次同步的时间，以及你导出用的家的坐标。备份只会说设置过家以及它的半径，所以恢复之后你要重新设置家。

## 什么时候写一份副本

- 同步之后，以及应用进入后台时，每 24 小时最多一次。
- 打开应用时，如果自动备份开着，而且上一份副本已经超过 7 天，或者还欠着一份副本。
- 重新联网时，只用来发送还欠着的副本。
- 你打开 **{{label backup.autoBackup}}** 时，立刻写一份。

没有夜间定时：应用必须打开过。之后每份记录副本都会从备份位置读回来，和发送的内容比对大小和 SHA-256，不一致的副本不算备份，会重新发送。一个月的活动会用它自己的校验来发送。失败的备份位置会自己重试。

## 副本去哪里

每次运行还会在手机本机写一份记录，替换上一份。iPhone 自己的设备备份会带上这个文件，所以用它设置的手机能找到它。Android 自己的备份对 Veloq 是关着的，不带任何东西。

| 备份位置 | 内容 | 旧副本 |
|---|---|---|
| 一个文件夹 | 所有选中的范围，iCloud Drive 里的文件夹除外，它只收名称、路段和设置 | 保留 |
| Google Drive（Android） | 所有选中的范围，放在只有 Veloq 能打开的隐藏文件夹里 | 清理 |
| iCloud Drive（iPhone） | 只有名称、路段和设置 | 清理 |
| WebDAV，比如 Nextcloud | 所有选中的范围，放在名为 Veloq 的文件夹里 | 保留 |

iCloud Drive 只收名称、路段和设置。在 iPhone 上打开活动数据或健康数据，会在警告之后停止备份到 iCloud。

WebDAV 地址在任何主机上都可以以 `http://` 开头。应用会先问服务器是否能通过 `https://` 应答，能的话就切换到那个地址。如果它只能通过 `http://` 应答，应用会警告你密码是未加密传输的。不管哪种情况，新的备份在离开手机之前都已经加密。

### 清理会保留什么

Google Drive 和 iCloud Drive 是你没法在应用里浏览的存储，所以每天一份备份会让它们无限增长。每次运行之后，它们会保留下面这些，删掉其余的：

- 最新的 {{fact backup.keepNewest}} 份副本；
- 最近 {{fact backup.keepWeeks}} 个有副本的周，每周最新的一份，周从星期一开始；
- 最近 {{fact backup.keepMonths}} 个有副本的月，每月最新的一份。

它数的是有副本的周和月，而不是日历上的周和月，所以长时间的空档不会让你丢掉空档两边的副本。刚写的那份副本绝不会被删，如果某次运行自己的副本不在列表里，就什么都不删。文件夹和 WebDAV 会一直增长，直到你自己整理。

### 更早的明文副本

上一个版本写的是未加密的 zip。Veloq 不会替你删掉它们，因为手机上没有任何东西能证明哪些 zip 是它写的。它们会留在备份位置，能访问那个地方的人都能读，直到你把它们删掉。打开备份历史，选一份明文副本，删除它。历史里没有删除选项的地方，就在那个备份位置自己的应用里删掉文件。明文 zip 仍然能读：恢复接受 `.sealed`、`.zip`、旧的 `.veloq` 设置文件和旧的 `.veloqdb` 数据库副本。

## 健康数据

在任何包含 Health Connect 或 Apple Health 数据的封存副本发往任何地方之前，应用会对这两者各问你一次，你同意之前什么都不发送。
