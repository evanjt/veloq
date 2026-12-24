---
title: De herstelsleutel
description: Wat de herstelsleutel is, waar je hem bewaart en wat er gebeurt als je hem kwijtraakt.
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

Je back-ups zijn verzegeld. De herstelsleutel opent ze op een telefoon die je bibliotheek nog nooit heeft gezien.

Open **{{label backup.sectionRecoveryKey}}** onder **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Hem tonen

De sleutel wordt getoond nadat de telefoon bevestigt dat jij het bent, met het slot dat je al gebruikt. Annuleer je, dan vraagt **{{label backup.recoveryKeyUnlock}}** opnieuw. De sleutel is een reeks korte groepen, en je kunt hem met of zonder de spaties terugtypen.

## Hem bewaren

Kies wat je over een jaar nog vindt:

- **{{label backup.recoveryKeyCopy}}** zet hem op het klembord, om ergens te plakken. Android krijgt te horen dat de tekst gevoelig is, dus hij wordt in voorvertoningen verborgen. Op iPhone blijft hij van je andere apparaten af en wordt hij na twee minuten verwijderd. Android heeft zo'n timer niet, dus de sleutel blijft daar tot er iets anders wordt gekopieerd.
- **{{label backup.recoveryKeySavePasswordManager}}** geeft hem aan je wachtwoordmanager.
- **{{label backup.recoveryKeySaveFile}}** schrijft een klein tekstbestand dat je naar jezelf kunt sturen of kunt printen. Veloq verwijdert zijn kopie zodra je het bestand op de telefoon bewaart of terugtreedt. Stuur je het via een andere app, dan wordt de kopie verwijderd de volgende keer dat Veloq vooraan staat, een minuut of meer later, zodat de andere app tijd heeft om hem te lezen. Oudere versies lieten een kopie in de cache achter, en Veloq verwijdert die bij het opstarten.

Bewaar hem ergens anders dan op de telefoon. Een sleutel die alleen op de telefoon staat die je kwijtraakt is geen herstelsleutel.

De wachtwoordmanagervermelding en het bestand dragen de dag waarop de sleutel is gemaakt. Een sleutel die op een andere dag is gemaakt wordt als nieuwe vermelding bewaard, dus hij vervangt niet degene die je al hebt.

## Veloq vertellen dat je het deed

Tik op **{{label backup.recoveryKeyIveSaved}}** zodra de sleutel ergens staat waar je hem vindt. Veloq gaat af op je woord en gaat door, en de back-ups die op de sleutel wachtten worden vrijgegeven. Je hoeft het niet te bewijzen.

Wil je eerst zeker weten dat de kopie leesbaar is, tik dan op **{{label backup.recoveryKeyCheckCopy}}**. Veloq vraagt om twee groepen van de sleutel. Een verkeerde groep vraagt je te controleren en het opnieuw te proberen, en er gaat niets verloren. Je kunt ook op **{{label backup.recoveryKeySkip}}** tikken bij die stap om de sleutel als bewaard te markeren zonder ze te typen. Een back-up kan nog steeds niet op een nieuwe telefoon worden geopend zonder de sleutel, dus bewaar de kopie.

## Als je hem kwijtraakt

Een back-up die is verzegeld met een sleutel die niemand heeft kan niet worden geopend. Veloq kan de sleutel niet resetten of terughalen, dus de uitkomst hangt af van wat je nog hebt.

**Heb je deze telefoon nog**, dan kan de sleutel worden vervangen. Tik op **{{label backup.recoveryKeyChange}}**, nadat het eigen slot van je telefoon bevestigt dat jij het bent. Er wordt een nieuwe sleutel gemaakt en getoond. Back-ups blijven de oude sleutel gebruiken tot je de nieuwe bewaart, dus bewaar de oude sleutel tot dan en gooi hem niet weg als je op Wijzigen tikt. Zodra de nieuwe sleutel is bewaard wordt alles opnieuw versleuteld onder die sleutel en opnieuw naar elke bestemming gestuurd, en de oude back-ups daar worden verwijderd zodra de nieuwe zijn bevestigd. De oude sleutel opent niets wat daarna is gemaakt. Een bestand dat je al hebt geëxporteerd of ergens anders hebt gekopieerd opent nog met de oude sleutel, dus bewaar de oude tot die weg zijn.

**Raak je zowel deze telefoon als de sleutel kwijt**, dan kan niemand de back-up openen, Veloq ook niet. Dat is definitief. Je begint dan opnieuw vanuit de diensten en bestanden waar je activiteiten vandaan kwamen.

Vraagt een herstel om de sleutel en heb je hem niet, dan zegt **{{label backup.recoveryKeyNoKey}}** waar je kunt zoeken. Open Veloq op je oude telefoon als je die nog hebt, of kijk in je wachtwoordmanager en je bewaarde bestanden. Heeft geen ervan de sleutel, dan kan niemand die back-up openen, Veloq ook niet.
