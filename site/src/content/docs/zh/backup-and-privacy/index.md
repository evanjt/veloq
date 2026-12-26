---
title: 备份与隐私
description: 保管好你的资料库，把它搬到另一部手机，把它导出来，或者删掉它。
sidebar:
  order: 1
translatedFrom: 9ad05c09df70194a918a457bf33e5f1ba6648bbf
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

你的资料库在你的手机上，所以除非你再做一份，手机就是唯一的副本。这个主题讲的是怎么做一份、怎么找回来、怎么导出来，以及怎么删掉。

这里的一切都不需要我们这边的账号。我们不保存你的训练数据。备份去哪里，由你自己选。

## 从这里开始

- [五分钟了解](in-five-minutes/)：“备份与恢复”界面，以及它最先请你做的那一件事。
- [恢复密钥](recovery-key/)：它是什么、放在哪里，以及没有它会怎样。
- [换到另一部手机](moving-phones/)：把你的资料库找回来。
- [手机丢了怎么办](if-your-phone-is-lost/)：手机不见了，该关掉什么、按什么顺序关。
- [导出你的数据](exporting/)：一个文件，你可以留着、在电脑上打开，或者交给别人。
- [把家的位置去掉](leaving-home-out/)：别让你住的地方出现在分享的轨迹里。
- [删除你的数据](deleting/)：退出登录，以及清空资料库。
- [家用服务器的证书](home-server-certificate/)：信任你家里 WebDAV 或 Nextcloud 服务器的证书。
- [出了问题怎么办](when-something-goes-wrong/)：备份可能给出的提示，以及每一条的意思。
