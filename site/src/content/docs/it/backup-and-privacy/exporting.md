---
title: Esportare i tuoi dati
description: Portare fuori la libreria in un unico file, cifrato o aperto, e cosa contiene ciascuno.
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

Un'esportazione è la tua intera libreria in un unico .zip, fatto adesso, da te, da conservare o da spostare.

Apri **{{label backup.sectionExport}}** sotto **{{label backup.title}}**.

{{walk backup-export}}

Tocca **{{label backup.exportBackup}}** e scegli una forma. Il foglio si apre che tu abbia salvato la chiave di recupero o no. Finché non l'hai fatto, viene offerta solo la forma non cifrata, e prima di scriverla viene chiesto il blocco del telefono. La forma cifrata compare una volta salvata la chiave.

## Cifrata

**{{label backup.exportEncrypted}}** è la forma consigliata. Si apre in Veloq su un altro telefono, o su un computer con la tua chiave di recupero. Chi trova il file non può leggerlo.

## Non cifrata

**{{label backup.exportDecrypted}}** è aperta e senza protezione. Le attività sono semplici file FIT e il registro è JSON leggibile. Veloq ti avvisa, perché il file contiene la posizione di casa e i tracciati non accorciati, e chiunque lo abbia può leggere i tuoi allenamenti. Scegli questa forma quando un altro programma deve leggere il file, e tienilo riservato.

La pagina **{{label backup.exportOpenGuide}}** è sul sito: [aprire un'esportazione sul tuo computer](/open-export/).

## Quale delle due è un back-up

Un'esportazione non è una pianificazione. È una copia che hai fatto in un giorno preciso. Per una copia che si tiene aggiornata da sola, usa il [back-up automatico](../in-five-minutes/).

## Una cosa da sapere su casa

Un'esportazione è una copia completa. Non accorcia i tracciati. [Lasciare fuori casa](../leaving-home-out/) dice quali esportazioni lo fanno.
