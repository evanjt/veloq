---
title: The recovery key
description: What the recovery key is, where to keep it, and what happens if you lose it.
sidebar:
  order: 3
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved by typing two of its groups back, or by skipping that check on your word.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#pickConfirmGroups
  - says: Skipping the check marks the key saved on your word, which releases the backups and exports that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: A new key replaces the old one for later backups and exports, and earlier ones still open with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
---

Your backups are sealed. The recovery key is what opens them on a phone that has never seen your library.

Open **{{label backup.sectionRecoveryKey}}** under **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Showing it

The key is shown after the phone confirms it is you, with the lock you already use. If you cancel, **{{label backup.recoveryKeyUnlock}}** asks again. The key is a run of short groups, and you can type it back with or without the spaces.

## Keeping it

Pick whichever you will find in a year:

- **{{label backup.recoveryKeyCopy}}** puts it on the clipboard, for pasting somewhere.
- **{{label backup.recoveryKeySavePasswordManager}}** hands it to your password manager.
- **{{label backup.recoveryKeySaveFile}}** writes a small text file you can send to yourself or print.

Keep it somewhere other than the phone. A key that only lives on the phone you lose is not a recovery key.

## Telling Veloq you did

Tap **{{label backup.recoveryKeyIveSaved}}**. Veloq asks for two groups of the key, to prove the copy you made is readable. A wrong group asks you to check and try again, and nothing is lost.

If you would rather not type them, tap **{{label backup.recoveryKeySkip}}**. Veloq takes your word that the key is saved and carries on. A backup still cannot be opened on a new phone without the key, so keep the copy.

## If you lose it

A backup sealed with a key nobody holds cannot be opened. Make a new one with **{{label backup.recoveryKeyChange}}**. A new key seals later backups and exports. Backups you already made still open with the old key, so keep the old one until those are gone.
