---
title: 删除你的数据
description: 退出登录、删除这部手机上的资料库，以及各自会保留什么。
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

有三种操作，只有最后一种会删掉你的资料库。

{{gallery library-actions signed-in}}

## {{label sources.remove}}

把一个来源从资料库中移除：intervals.icu、Garmin 密钥、导入的文件，或者手机上的健康数据库。它带来的每一项活动和数据都留在资料库里，仍然计入你的路段、纪录和热力图。确认框会写明哪些功能会停下，比如 Veloq 关闭期间的计划训练、上传和提醒。移除 intervals.icu 也可能终止 Veloq 在 intervals.icu 的访问权限，确认框会说明这一点。

## {{label settings.signOut}}

退出你登录时所用的来源。没有连接其他来源时，你的活动、路段和设置都留在手机上，所以重新登录同一个账号很快，而且不需要网络。

连接了其他来源时，退出登录会像 {{label sources.remove}} 那样移除你登录时所用的来源。资料库仍然在其他来源上保持打开，确认框会列出它们的名字。

## {{label settings.deleteLibrary}}

退出登录，并删除这部手机上的资料库。无法撤销。在动手之前，它会先显示一份分四部分的清单：

- 重新登录后会回来的内容，比如来自 intervals.icu 的活动，以及从中找到的路段；
- 永久删除的内容，比如你对活动、标签、阈值和区间的修改，路段的名称和编辑，备份设置，备份用的恢复密钥，已配对的传感器，力量训练记录和已连接的浏览器；
- 留在手机上的内容，也就是你在手机上录制的活动；
- 已经保存到文件夹、服务器、Google Drive 或 iCloud Drive 的备份，清除操作不会动它们。只有备份确实放在这些地方时，清单才会列出。

请读一下中间那一部分，它最要紧。如果你想先留一份副本，确认框会先提供备份，然后再问你一次。如果已经有备份放在文件夹、服务器、Google Drive 或 iCloud Drive，而你还没有把恢复密钥输入一遍来验证，确认框会先提供 **{{label alerts.disconnectAndClearShowKey}}**。删除之前请先把密钥存好，因为手机会忘掉它，放在别处的备份只能用你另存的那一份打开。想看备份里有什么、会去哪里，请看 **{{label backup.title}}**。

{{walk settings-backup}}

## 它够不到的地方

你已经放在文件夹、服务器、Google Drive 或 iCloud Drive 的备份，会留在你放的地方。退出 Google Drive 不会删掉那里的备份，Veloq 也会继续出现在你 Google 账号的已连接应用里，直到你在那边把它移除。移除它，或者在 Drive 的设置里删除隐藏的应用数据，才会删掉这些备份。请到备份所在的地方去删。

我们保存的数据很少：登录代理，以及你设备的推送令牌。[删除你的 Veloq 数据](/delete-data/)说明了怎么请求把它们删掉。
