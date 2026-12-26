---
title: Naar een andere telefoon verhuizen
description: Je bibliotheek terugkrijgen op een nieuwe telefoon, uit een bestemming of een bestand.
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

Je hebt twee dingen nodig op de nieuwe telefoon: je aanmelding en de herstelsleutel. Haal de sleutel op voordat je de oude wist.

## De makkelijke manier

Log in op de nieuwe telefoon, of begin zonder account. Vindt Veloq een back-up, dan zegt een kaart in de feed dat en toont hij wanneer hij is geschreven. Er wordt niets toegepast tot jij ja zegt. Zeg je nee, dan kun je op elk moment herstellen vanuit **{{label backup.title}}**.

Is de back-up verzegeld, dan vraagt Veloq om de herstelsleutel. Typ hem met of zonder de spaties.

## Met de hand herstellen

Open **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** opent een back-upbestand dat je bewaarde.
- **{{label backup.history}}** somt de back-ups op bij elke bestemming die je hebt ingesteld. Stel dezelfde plek eerst in op de nieuwe telefoon en tik dan op **{{label backup.restoreFromDestination}}**.

De kopie op het apparaat staat niet in die lijst. Op een iPhone komt hij vanzelf terug, op een nieuwe telefoon, uit de eigen back-up van de iPhone. Op Android verhuist niets op de telefoon naar een nieuwe, dus voeg in plaats daarvan een map, een server of Google Drive toe. Om te herstellen op een telefoon die al een bibliotheek heeft, voeg je een map of een server toe en importeer je daarvandaan.

Google Drive wordt alleen op Android aangeboden, en zijn back-ups staan in een map die alleen Veloq kan openen. Ze kunnen niet op een iPhone worden hersteld. Kun je van Android naar een iPhone gaan, voeg dan een map of een server toe naast Drive. Je activiteiten synchroniseren nog steeds opnieuw vanuit intervals.icu of Garmin.

## Wat terugkomt

Herstellen vervangt je instellingen en sectienamen door die van de back-up. Je activiteiten komen terug van waar ze vandaan kwamen, intervals.icu of Garmin, terwijl ze opnieuw synchroniseren, en je sectienamen vinden ze zodra ze aankomen. Activiteiten die geen verbonden bron heeft zitten alleen in de back-up als je activiteitsgegevens aanzette onder **{{label backup.sectionDestinations}}**.

Elke telefoon houdt zijn eigen bibliotheek. Namen, secties, labels en gekoppelde lifts die je op de ene telefoon wijzigt bereiken de andere niet. Activiteiten wel, via de diensten die je verbindt.

## Een back-up van een andere bibliotheek op de telefoon

Bewaart de telefoon al een back-up van een andere bibliotheek, dan zet Veloq zijn eigen back-ups stil om die niet te overschrijven. Op de feed van een bibliotheek in gebruik wordt hij nooit aangeboden. Open **{{label backup.title}}**: hij staat er als **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** opent hem en vraagt voordat er iets vervangen wordt. **{{label backup.foreignRecordReplace}}** vraagt nog eens en laat dan de volgende back-up hem overschrijven.

## Eén ding dat het niet meeneemt

Een back-up bevat nooit je thuislocatie. Na een herstel zegt Veloq dat het thuis is weggelaten en biedt het **{{label backup.setExportHome}}** aan. Tot je hem opnieuw instelt laten exports het begin en einde van elke activiteit weg. [Thuis weglaten](../leaving-home-out/) zegt waarom.
