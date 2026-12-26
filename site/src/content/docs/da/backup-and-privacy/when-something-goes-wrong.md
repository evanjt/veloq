---
title: Når noget går galt
description: Hvad beskederne om backup og gendannelse betyder, og hvad du skal gøre ved hver.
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

Åbn **{{label backup.title}}**. En fejl vises på den destination, der fejlede, med dagen for det seneste forsøg.

{{walk settings-backup}}

## Backups er sat på pause

**{{label backup.pausedForKey}}.** Åbn [gendannelsesnøglen](../recovery-key/) og gem den.

## En destination bliver afvist

- **Serveren afviste dit brugernavn eller din adgangskode.** Redigér destinationen og test forbindelsen igen.
- **Serveren kunne ikke finde backupmappen.** Serveradressen er forkert. Tjek den.
- **Serveren har ikke mere plads.** Frigør noget, eller vælg en anden destination.
- **Google Drev kræver, at du logger ind igen.** Tryk på **{{label backup.carrierGoogleDriveSignIn}}** ved siden af Google Drev.
- **Veloq kan ikke længere nå backupmappen.** Vælg mappen igen.
- **Veloq kunne ikke skrive backuppen på denne telefon.** Telefonen er fuld. Frigør lidt lagerplads, og tag så backup.

## Den prøver igen

**Serveren svarede ikke** og **Veloq kunne ikke nå serveren** er ikke din skyld og kræver intet af dig. Veloq prøver igen senere. Det samme gælder en backup, den skrev, men ikke kunne læse tilbage for at tjekke.

Et kort udfald vises ikke. Hvis en destination ikke har svaret i tre dage eller mere, nævner skærmen Backup & gendannelse den på en linje for sig med den dag, den sidst svarede, og fejlen vises på den destination. Den øverste linje nævner kun de steder, der har den nyeste kopi. Når destinationen svarer igen, forsvinder dens linje og fejlen. Backuprækken på skærmen med baggrundsjob giver det samme svar: den venter, mens en kopi står til gode, og har kun brug for dig ved en fejl, som denne skærm også nævner.

## En gendannelse lykkedes ikke

- **Den nøgle åbner ikke denne backup.** Den nøgle, du skrev, er ikke den, der forseglede den. Hvis du har skiftet nøglen, kan backuppen være fra før. Prøv den gamle.
- **Denne backup hører til en anden konto.** Log ind på den konto for at gendanne den.
- **Backupfilen er tom eller mangler.** Filen kom ikke helt med. Hent den igen.

Intet fra en gendannelse, der stoppede, bliver anvendt. Den genoptages af sig selv ved næste start, eller du kan **{{label backup.discardImport}}** den, og dit bibliotek forbliver, som det er.
