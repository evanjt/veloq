---
title: Als er iets misgaat
description: Wat de berichten over back-up en herstel betekenen, en wat je ermee doet.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Open **{{label backup.title}}**. Een fout verschijnt bij de bestemming die faalde, met de dag van de laatste poging.

{{walk settings-backup}}

## Back-ups zijn gepauzeerd

**{{label backup.pausedForKey}}.** Open [de herstelsleutel](../recovery-key/) en bewaar hem.

## Een bestemming wordt geweigerd

- **De server heeft je gebruikersnaam of wachtwoord geweigerd.** Bewerk de bestemming en test de verbinding opnieuw.
- **De server kon de back-upmap niet vinden.** Het serveradres is fout. Controleer het.
- **De server heeft geen ruimte meer.** Maak wat vrij, of kies een andere bestemming.
- **Google Drive vraagt je opnieuw in te loggen.** Tik op **{{label backup.carrierGoogleDriveSignIn}}** naast Google Drive.
- **Veloq kan de back-upmap niet meer bereiken.** Kies de map opnieuw.
- **Veloq kon de back-up niet op deze telefoon schrijven.** De telefoon is vol. Maak wat opslag vrij en maak dan een back-up.

## Hij probeert het opnieuw

**De server reageerde niet** en **Veloq kon de server niet bereiken** zijn niet jouw schuld en vragen niets van je. Veloq probeert het later opnieuw. Hetzelfde geldt voor een back-up die hij schreef maar niet kon teruglezen om te controleren.

Een korte storing wordt niet getoond. Heeft een bestemming drie dagen of langer niet geantwoord, dan noemt het scherm Back-up en herstel hem op een eigen regel met de dag waarop hij voor het laatst antwoordde, en de fout verschijnt bij die bestemming. De bovenste regel noemt alleen de plekken die de nieuwste kopie hebben. Zodra de bestemming weer antwoordt verdwijnen zijn regel en de fout. De back-upregel op het scherm met achtergrondtaken geeft hetzelfde antwoord: hij wacht zolang een kopie openstaat en heeft je alleen nodig voor een fout die dit scherm noemt.

## Een herstel is niet gelukt

- **Die sleutel opent deze back-up niet.** De sleutel die je typte is niet degene die hem verzegelde. Heb je de sleutel gewijzigd, dan kan de back-up van daarvoor zijn. Probeer de oude.
- **Deze back-up hoort bij een ander account.** Log in bij dat account om hem te herstellen.
- **Het back-upbestand is leeg of ontbreekt.** Het bestand kwam niet helemaal over. Haal het opnieuw op.

Niets van een herstel dat stopte wordt toegepast. Het gaat vanzelf verder bij de volgende start, of je kunt het **{{label backup.discardImport}}** en je bibliotheek blijft zoals hij is.
