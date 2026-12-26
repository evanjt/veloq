---
title: Gendannelsesnøglen
description: Hvad gendannelsesnøglen er, hvor du skal gemme den, og hvad der sker, hvis du mister den.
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

Dine backups er forseglet. Gendannelsesnøglen er det, der åbner dem på en telefon, som aldrig har set dit bibliotek.

Åbn **{{label backup.sectionRecoveryKey}}** under **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Vis den

Nøglen vises, når telefonen har bekræftet, at det er dig, med den lås, du allerede bruger. Annullerer du, spørger **{{label backup.recoveryKeyUnlock}}** igen. Nøglen er en række korte grupper, og du kan skrive den med eller uden mellemrum.

## Gem den

Vælg det, du kan finde om et år:

- **{{label backup.recoveryKeyCopy}}** lægger den på udklipsholderen, så du kan indsætte den et andet sted. Android får at vide, at teksten er følsom, så den skjules i forhåndsvisninger. På iPhone bliver den væk fra dine andre enheder og fjernes efter to minutter. Android har ingen sådan timer, så nøglen bliver liggende, til noget andet kopieres.
- **{{label backup.recoveryKeySavePasswordManager}}** giver den til din adgangskodeadministrator.
- **{{label backup.recoveryKeySaveFile}}** skriver en lille tekstfil, du kan sende til dig selv eller printe. Veloq sletter sin kopi, når du gemmer filen på telefonen eller bakker ud. Sender du den via en anden app, slettes kopien næste gang Veloq er forrest, et minut eller mere senere, så den anden app får tid til at læse den. Ældre versioner efterlod en kopi i cachen, og Veloq fjerner den ved start.

Gem den et andet sted end på telefonen. En nøgle, der kun findes på den telefon, du mister, er ikke en gendannelsesnøgle.

Posten i adgangskodeadministratoren og filen bærer den dag, nøglen blev lavet. En nøgle, der er lavet en anden dag, gemmes som en ny post, så den ikke erstatter den, du allerede har.

## Fortæl Veloq, at du har gjort det

Tryk på **{{label backup.recoveryKeyIveSaved}}**, når nøglen ligger et sted, du kan finde den. Veloq tager dig på ordet og fortsætter, og de backups, der ventede på nøglen, bliver frigivet. Du behøver ikke bevise noget.

Vil du først være sikker på, at kopien kan læses, så tryk på **{{label backup.recoveryKeyCheckCopy}}**. Veloq beder om to grupper af nøglen. En forkert gruppe beder dig tjekke og prøve igen, og intet går tabt. Du kan også trykke på **{{label backup.recoveryKeySkip}}** på det trin for at markere nøglen som gemt uden at skrive dem. En backup kan stadig ikke åbnes på en ny telefon uden nøglen, så behold kopien.

## Hvis du mister den

En backup, der er forseglet med en nøgle, ingen har, kan ikke åbnes. Veloq kan ikke nulstille eller gendanne nøglen, så udfaldet afhænger af, hvad du stadig har.

**Hvis du stadig har denne telefon**, kan nøglen udskiftes. Tryk på **{{label backup.recoveryKeyChange}}**, når telefonens egen lås har bekræftet, at det er dig. Der laves og vises en ny nøgle. Backups bruger den gamle nøgle, til du har gemt den nye, så behold den gamle nøgle til da, og smid den ikke væk, når du trykker på Skift. Når den nye nøgle er gemt, bliver alt krypteret igen under den og sendt igen til hver destination, og de gamle backups dér fjernes, når de nye er bekræftet. Den gamle nøgle åbner intet, der er lavet efter det. En fil, du allerede har eksporteret eller kopieret andetsteds hen, kan stadig åbnes med den gamle nøgle, så behold den gamle, til de filer er væk.

**Hvis du mister både denne telefon og nøglen**, kan ingen åbne backuppen, Veloq heller ikke. Det er endeligt. Du ville starte forfra fra de tjenester og filer, dine aktiviteter kom fra.

Hvis en gendannelse beder om nøglen, og du ikke har den, fortæller **{{label backup.recoveryKeyNoKey}}**, hvor du kan lede. Åbn Veloq på din gamle telefon, hvis du stadig har den, eller tjek din adgangskodeadministrator og dine gemte filer. Hvis ingen af dem har nøglen, kan ingen åbne den backup, Veloq heller ikke.
