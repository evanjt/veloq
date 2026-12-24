---
title: Je gegevens exporteren
description: Je bibliotheek als één bestand meenemen, versleuteld of open, en wat elk bevat.
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Een export is je hele bibliotheek in één .zip, nu door jou gemaakt, om te bewaren of te verhuizen.

Open **{{label backup.sectionExport}}** onder **{{label backup.title}}**.

{{walk backup-export}}

Tik op **{{label backup.exportBackup}}** en kies een vorm. Het blad opent of je je herstelsleutel nu bewaard hebt of niet. Tot je dat hebt gedaan wordt alleen de ontsleutelde vorm aangeboden, en wordt het slot van je telefoon gevraagd voordat hij wordt geschreven. De versleutelde vorm verschijnt zodra je de sleutel bewaart.

## Versleuteld

**{{label backup.exportEncrypted}}** is de aanbevolen vorm. Hij opent in Veloq op een andere telefoon, of op een computer met je herstelsleutel. Iemand die het bestand vindt kan het niet lezen.

## Ontsleuteld

**{{label backup.exportDecrypted}}** is open en onbeschermd. Activiteiten zijn gewone FIT-bestanden en de administratie is leesbare JSON. Veloq waarschuwt je, omdat het bestand je thuislocatie en niet-ingekorte tracks bevat, en iedereen die het heeft je training kan lezen. Kies het als een ander programma het bestand moet lezen, en houd het privé.

De pagina **{{label backup.exportOpenGuide}}** staat op de site: [een export openen op je computer](/open-export/).

## Welke een back-up is

Een export is geen schema. Het is een kopie die je op één dag maakte. Voor een kopie die zichzelf actueel houdt gebruik je [automatische back-up](../in-five-minutes/).

## Eén ding om te weten over thuis

Een export is een volledige kopie. Hij kort de tracks niet in. [Thuis weglaten](../leaving-home-out/) zegt welke exports dat wel doen.
