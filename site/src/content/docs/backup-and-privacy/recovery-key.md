---
title: The recovery key
description: What the recovery key is, where to keep it, and what happens if you lose it.
sidebar:
  order: 3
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

Your backups are sealed. The recovery key is what opens them on a phone that has never seen your library.

Open **{{label backup.sectionRecoveryKey}}** under **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Showing it

The key is shown after the phone confirms it is you, with the lock you already use. If you cancel, **{{label backup.recoveryKeyUnlock}}** asks again. The key is a run of short groups, and you can type it back with or without the spaces.

## Keeping it

Pick whichever you will find in a year:

- **{{label backup.recoveryKeyCopy}}** puts it on the clipboard, for pasting somewhere. Android is told the text is sensitive, so it is hidden from previews. On iPhone it stays off your other devices and is removed after two minutes. Android has no such timer, so the key stays there until something else is copied.
- **{{label backup.recoveryKeySavePasswordManager}}** hands it to your password manager.
- **{{label backup.recoveryKeySaveFile}}** writes a small text file you can send to yourself or print. Veloq deletes its copy once you save the file to the phone or back out. When you send it through another app, the copy is deleted the next time Veloq is in front, a minute or more later, so the other app has time to read it. Older versions left a copy in the cache, and Veloq removes it at launch.

Keep it somewhere other than the phone. A key that only lives on the phone you lose is not a recovery key.

The password manager entry and the file carry the day the key was made. A key made on another day is saved as a new entry, so it does not replace the one you already have.

## Telling Veloq you did

Tap **{{label backup.recoveryKeyIveSaved}}** once the key is somewhere you will find it. Veloq takes your word and carries on, and the backups that were waiting for the key are released. You do not have to prove it.

If you want to be sure the copy is readable first, tap **{{label backup.recoveryKeyCheckCopy}}**. Veloq asks for two groups of the key. A wrong group asks you to check and try again, and nothing is lost. You can also tap **{{label backup.recoveryKeySkip}}** on that step to mark the key saved without typing them. A backup still cannot be opened on a new phone without the key, so keep the copy.

## If you lose it

A backup sealed with a key nobody holds cannot be opened. Veloq cannot reset or recover the key, so the outcome depends on what you still have.

**If you still have this phone**, the key can be replaced. Tap **{{label backup.recoveryKeyChange}}**, after your phone's own lock confirms it is you. A new key is made and shown. Backups keep using the old key until you save the new one, so keep the old key until then and do not discard it when you tap Change. Once the new key is saved, everything is encrypted again under it and sent again to each destination, and the old backups there are removed once the new ones are confirmed. The old key opens nothing made after that. A file you already exported or copied elsewhere still opens with the old key, so keep the old one until those are gone.

**If you lose both this phone and the key**, nobody can open the backup, Veloq included. That is final. You would start again from the services and files your activities came from.

If a restore asks for the key and you do not have it, **{{label backup.recoveryKeyNoKey}}** says where to look. Open Veloq on your old phone if you still have it, or check your password manager and your saved files. If none of them has the key, nobody can open that backup, Veloq included.
