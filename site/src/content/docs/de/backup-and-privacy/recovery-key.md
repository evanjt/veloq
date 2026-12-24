---
title: Der Wiederherstellungsschlüssel
description: Was der Wiederherstellungsschlüssel ist, wo du ihn aufbewahrst und was passiert, wenn du ihn verlierst.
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

Deine Backups sind versiegelt. Der Wiederherstellungsschlüssel öffnet sie auf einem Telefon, das deine Bibliothek noch nie gesehen hat.

Öffne **{{label backup.sectionRecoveryKey}}** unter **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Anzeigen

Der Schlüssel wird angezeigt, nachdem das Telefon mit der Sperre, die du ohnehin benutzt, bestätigt hat, dass du es bist. Wenn du abbrichst, fragt **{{label backup.recoveryKeyUnlock}}** erneut. Der Schlüssel besteht aus einer Reihe kurzer Gruppen, und du kannst ihn mit oder ohne Leerzeichen eintippen.

## Aufbewahren

Wähle, was du in einem Jahr noch findest:

- **{{label backup.recoveryKeyCopy}}** legt ihn in die Zwischenablage, damit du ihn irgendwo einfügen kannst. Android wird mitgeteilt, dass der Text sensibel ist, deshalb wird er in Vorschauen ausgeblendet. Auf dem iPhone bleibt er von deinen anderen Geräten fern und wird nach zwei Minuten entfernt. Android hat keinen solchen Timer, der Schlüssel bleibt also dort, bis etwas anderes kopiert wird.
- **{{label backup.recoveryKeySavePasswordManager}}** übergibt ihn deinem Passwortmanager.
- **{{label backup.recoveryKeySaveFile}}** schreibt eine kleine Textdatei, die du dir selbst schicken oder ausdrucken kannst. Veloq löscht seine Kopie, sobald du die Datei auf dem Telefon speicherst oder zurückgehst. Wenn du sie über eine andere App schickst, wird die Kopie gelöscht, sobald Veloq das nächste Mal im Vordergrund ist, eine Minute oder mehr später, damit die andere App Zeit hat, sie zu lesen. Ältere Versionen haben eine Kopie im Cache hinterlassen, und Veloq entfernt sie beim Start.

Bewahre ihn an einem anderen Ort als dem Telefon auf. Ein Schlüssel, der nur auf dem Telefon liegt, das du verlierst, ist kein Wiederherstellungsschlüssel.

Der Eintrag im Passwortmanager und die Datei tragen den Tag, an dem der Schlüssel erstellt wurde. Ein Schlüssel, der an einem anderen Tag erstellt wurde, wird als neuer Eintrag gespeichert und ersetzt also nicht den, den du schon hast.

## Veloq Bescheid sagen

Tippe auf **{{label backup.recoveryKeyIveSaved}}**, sobald der Schlüssel irgendwo liegt, wo du ihn findest. Veloq nimmt dich beim Wort und macht weiter, und die Backups, die auf den Schlüssel gewartet haben, werden freigegeben. Du musst nichts beweisen.

Wenn du vorher sichergehen willst, dass die Kopie lesbar ist, tippe auf **{{label backup.recoveryKeyCheckCopy}}**. Veloq fragt nach zwei Gruppen des Schlüssels. Bei einer falschen Gruppe wirst du gebeten, nachzusehen und es noch einmal zu versuchen, und nichts geht verloren. Du kannst in diesem Schritt auch auf **{{label backup.recoveryKeySkip}}** tippen, um den Schlüssel als gesichert zu markieren, ohne sie einzutippen. Ein Backup lässt sich auf einem neuen Telefon trotzdem nicht ohne den Schlüssel öffnen, also behalte die Kopie.

## Wenn du ihn verlierst

Ein Backup, das mit einem Schlüssel versiegelt ist, den niemand hat, lässt sich nicht öffnen. Veloq kann den Schlüssel nicht zurücksetzen oder wiederherstellen, es hängt also davon ab, was du noch hast.

**Wenn du dieses Telefon noch hast**, lässt sich der Schlüssel ersetzen. Tippe auf **{{label backup.recoveryKeyChange}}**, nachdem die Sperre deines Telefons bestätigt hat, dass du es bist. Ein neuer Schlüssel wird erstellt und angezeigt. Backups nutzen weiter den alten Schlüssel, bis du den neuen gespeichert hast. Behalte den alten Schlüssel also bis dahin und wirf ihn nicht weg, wenn du auf „Ändern“ tippst. Sobald der neue Schlüssel gespeichert ist, wird alles damit neu verschlüsselt und erneut an jedes Ziel gesendet, und die alten Backups dort werden entfernt, sobald die neuen bestätigt sind. Der alte Schlüssel öffnet nichts, was danach entsteht. Eine Datei, die du schon exportiert oder anderswohin kopiert hast, lässt sich weiter mit dem alten Schlüssel öffnen. Behalte den alten also, bis diese Dateien weg sind.

**Wenn du dieses Telefon und den Schlüssel verlierst**, kann niemand das Backup öffnen, auch Veloq nicht. Das ist endgültig. Du würdest wieder bei den Diensten und Dateien anfangen, aus denen deine Aktivitäten kamen.

Wenn eine Wiederherstellung nach dem Schlüssel fragt und du ihn nicht hast, sagt **{{label backup.recoveryKeyNoKey}}**, wo du nachsehen kannst. Öffne Veloq auf deinem alten Telefon, falls du es noch hast, oder sieh in deinem Passwortmanager und deinen gesicherten Dateien nach. Wenn keiner davon den Schlüssel hat, kann niemand dieses Backup öffnen, auch Veloq nicht.
