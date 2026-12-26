---
title: 恢复密钥
description: 恢复密钥是什么、放在哪里，以及丢了会怎样。
sidebar:
  order: 3
translatedFrom: a775a445f211d564d30f2c1528ebb430234bac3c
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved when you tap I've saved it, on your word. Typing two of its groups back is an optional check of your copy.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#markSaved
  - says: Copying the key marks it sensitive on Android, and on iPhone keeps it off other devices and removes it from the clipboard after two minutes.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#KEY_CLIPBOARD_LIFE_MS
  - says: The key file is written to a folder of its own and deleted at once when you save it to the phone or back out, or the next time Veloq is in front a minute after you shared it, and any copy an older version left is removed at launch.
    proof: src/shared/native/shareFile.ts#shareSecretText
  - says: Saving the key marks it saved on your word, with no check needed, which releases the backups that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: Changing the key makes a new key, and backups keep using the old key until the new one is saved. Then everything is encrypted again under the new key, the old key opens nothing made after that, and a file already exported or copied elsewhere still opens with the old key.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: The device's own lock is asked before the key is changed.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
  - says: Veloq cannot reset or recover the key, because the key is made on the phone and the backup is sealed under it.
    proof: src/features/settings/lib/backup/backupKey.ts#makeSealedKey
  - says: With the phone in hand, Change makes a new key, and the backups are encrypted again under it once you save it.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: Losing both the phone and the key leaves nobody able to open the backup, Veloq included.
    proof: src/features/settings/lib/backup/backupKey.ts#sealUnder
  - says: Activities come back from the services they were synced from after a restore.
    proof: src/i18n/locales/en-GB.json#scopeMetadataCaptionFrom
---

你的备份是加密的。在一部从没见过你资料库的手机上，是恢复密钥把它们打开。

打开 **{{label backup.title}}** 下的 **{{label backup.sectionRecoveryKey}}**。

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## 显示它

手机用你平时用的锁确认是你本人之后，才会显示密钥。如果你取消，**{{label backup.recoveryKeyUnlock}}** 会再问一次。密钥是一串短的分组，你可以带空格或不带空格地输入。

## 保管它

选一个你一年后还找得到的办法：

- **{{label backup.recoveryKeyCopy}}** 会把它放进剪贴板，方便你粘贴到别处。Android 会被告知这段文字是敏感内容，所以预览里会隐藏它。在 iPhone 上，它不会同步到你的其他设备，两分钟后会被清除。Android 没有这样的计时，所以密钥会一直留在剪贴板里，直到你复制了别的东西。
- **{{label backup.recoveryKeySavePasswordManager}}** 会把它交给你的密码管理器。
- **{{label backup.recoveryKeySaveFile}}** 会写出一个小的文本文件，你可以发给自己或打印出来。你把文件存到手机上或退出时，Veloq 就会删掉它自己的那份副本。如果你通过别的应用发送，这份副本会在下一次 Veloq 回到前台时删除，也就是一分钟或更久之后，好让那个应用有时间读取。旧版本曾在缓存里留下一份副本，Veloq 会在启动时把它删掉。

请放在手机以外的地方。只存在你丢掉的那部手机里的密钥，不算恢复密钥。

密码管理器里的条目和文件都带有密钥生成的日期。在另一天生成的密钥会存成新条目，所以不会替换你已有的那一条。

## 告诉 Veloq 你存好了

当密钥放在你找得到的地方，就点 **{{label backup.recoveryKeyIveSaved}}**。Veloq 相信你的话并继续，等着这个密钥的备份会被放行。你不用证明什么。

如果你想先确认这份副本能读，就点 **{{label backup.recoveryKeyCheckCopy}}**。Veloq 会请你输入密钥的两个分组。输错了会请你检查后重试，什么都不会丢。你也可以在那一步点 **{{label backup.recoveryKeySkip}}**，不输入就把密钥标记为已保存。没有密钥，备份仍然没法在新手机上打开，所以请保管好那份副本。

## 如果你把它弄丢了

没有人持有密钥的备份是打不开的。Veloq 不能重置或找回密钥，所以结果取决于你手里还剩什么。

**如果你还有这部手机**，密钥可以更换。在手机自己的锁确认是你本人之后，点 **{{label backup.recoveryKeyChange}}**。会生成并显示一个新密钥。在你保存新密钥之前，备份继续使用旧密钥，所以在那之前请留着旧密钥，点“更换”时不要把它丢掉。新密钥一保存，所有内容就会用它重新加密，并重新发送到每个备份位置，新的备份确认之后，那里的旧备份就会被移除。旧密钥打不开在那之后生成的任何东西。你已经导出或复制到别处的文件，仍然用旧密钥打开，所以在那些文件都处理掉之前，请留着旧密钥。

**如果你同时丢了这部手机和密钥**，没有人能打开备份，Veloq 也不行。这是定局。你只能从你的活动原来所在的服务和文件重新开始。

如果恢复时要求输入密钥而你没有，**{{label backup.recoveryKeyNoKey}}** 会告诉你去哪里找。如果旧手机还在，就在旧手机上打开 Veloq，或者查看你的密码管理器和保存的文件。如果这些地方都没有密钥，就没有人能打开那份备份，Veloq 也不行。
