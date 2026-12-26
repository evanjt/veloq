---
title: Passare a un altro telefono
description: Rimettere la tua libreria su un telefono nuovo, da una destinazione o da un file.
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

Sul telefono nuovo ti servono due cose: il tuo accesso e la chiave di recupero. Recupera la chiave prima di cancellare il vecchio.

## La via facile

Accedi sul telefono nuovo, oppure parti senza account. Se Veloq trova un back-up, una scheda nel feed te lo dice e mostra quando è stato scritto. Non viene applicato nulla finché non dici di sì. Se dici di no, puoi ripristinare in qualsiasi momento da **{{label backup.title}}**.

Se il back-up è sigillato, Veloq chiede la chiave di recupero. Scrivila con o senza spazi.

## Ripristinare a mano

Apri **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** apre un file di back-up che hai salvato.
- **{{label backup.history}}** elenca i back-up di ogni destinazione che hai configurato. Prima configura lo stesso posto sul telefono nuovo, poi tocca **{{label backup.restoreFromDestination}}**.

La copia sul dispositivo non è in quell'elenco. Su un iPhone torna da sola, su un telefono nuovo, dal back-up dell'iPhone stesso. Su Android nulla di ciò che è sul telefono passa a uno nuovo, quindi aggiungi invece una cartella, un server o Google Drive. Per ripristinare su un telefono che ha già una libreria, aggiungi una cartella o un server e importa da lì.

Google Drive è offerto solo su Android e i suoi back-up stanno in una cartella che solo Veloq può aprire. Non si possono ripristinare su un iPhone. Se potresti passare da Android a un iPhone, aggiungi una cartella o un server oltre a Drive. Le tue attività si sincronizzano comunque di nuovo da intervals.icu o Garmin.

## Cosa torna

Il ripristino sostituisce le tue impostazioni e i nomi delle sezioni con quelli del back-up. Le tue attività tornano da dove venivano, intervals.icu o Garmin, man mano che si sincronizzano di nuovo, e i nomi delle tue sezioni le ritrovano appena arrivano. Le attività che nessuna fonte collegata conserva sono nel back-up solo se hai attivato i dati delle attività in **{{label backup.sectionDestinations}}**.

Ogni telefono tiene la propria libreria. Nomi, sezioni, etichette e pesi abbinati che cambi su un telefono non arrivano all'altro. Le attività sì, tramite i servizi che colleghi.

## Un back-up di un'altra libreria sul telefono

Se il telefono contiene già un back-up scritto da un'altra libreria, Veloq smette di scrivere i propri back-up per non sovrascriverlo. Quel back-up non viene mai offerto nel feed di una libreria in uso. Apri **{{label backup.title}}** e il record compare come **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** apre quel record e chiede conferma prima di sostituire qualcosa. **{{label backup.foreignRecordReplace}}** chiede ancora una volta, poi lascia che il prossimo back-up lo sovrascriva.

## Una cosa che non porta con sé

Un back-up non contiene mai la posizione di casa. Dopo un ripristino, Veloq ti dice che la casa è stata lasciata fuori e offre **{{label backup.setExportHome}}**. Finché non la reimposti, le esportazioni omettono l'inizio e la fine di ogni attività. [Lasciare fuori casa](../leaving-home-out/) spiega perché.
