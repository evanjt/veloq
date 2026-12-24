---
title: Als je telefoon kwijt is
description: Wat je uitzet, en in welke volgorde, als een telefoon met je bibliotheek erop kwijt of gestolen is.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Doe deze stappen op volgorde. Elke stap sluit één plek af die de verloren telefoon nog kan bereiken. De telefoon zelf komt eerst, want alleen het platform kan erbij.

## Op volgorde

1. **Vergrendel of wis de telefoon.** Gebruik Zoek mijn op een iPhone, of Zoek mijn apparaat op Android. De telefoon wissen verwijdert Veloq en de bibliotheek erop.
2. **Verwijder Veloq in de instellingen van intervals.icu.** De telefoon kan je account lezen tot je dat doet. Je activiteiten blijven onaangeroerd in intervals.icu.
3. **Wijzig het wachtwoord op je WebDAV-server.** Sla dit over als je niet naar een WebDAV-server een back-up maakte. Automatische back-up bewaart de login op de telefoon.
4. **Verwijder Veloq uit je Google-account.** Sla dit over als je niet naar Google Drive een back-up maakte. Back-ups die al zijn geschreven blijven in je Drive tot je ze verwijdert.
5. **Verwijder de Garmin-sleutel bij Garmin.** Sla dit over als je niet met een sleutel bij Garmin inlogde. De sleutel wordt op de telefoon bewaard.
6. **Ontkoppel de oude telefoon op elke computer.** Open de lijst met apparaten in [Connect](../../connect/linking-a-computer/) op elke computer die was gekoppeld, en ontkoppel daar de telefoon.
7. **Herstel op de nieuwe telefoon.** Log in en volg dan [Naar een andere telefoon verhuizen](../moving-phones/). Herstel zodra de verloren telefoon niet meer naar je back-up kan schrijven.
8. **Vervang de herstelsleutel als hij op de verloren telefoon stond.** Maak na het herstel een nieuwe sleutel. Back-ups blijven de oude sleutel gebruiken tot de nieuwe is bewaard. Een bestand dat je exporteerde of ergens anders kopieerde opent nog met de oude sleutel.

## Wat niet ongedaan kan worden gemaakt

Niemand kan van buitenaf in een verloren telefoon reiken. Veloq kan hem van hieruit niet wissen, vergrendelen of stoppen. De stappen hierboven sluiten af wat de telefoon kan bereiken. Ze verwijderen niet wat de telefoon al bevat.

Stond de herstelsleutel alleen op de verloren telefoon, dan kan niemand de back-ups openen die hij verzegelde. Veloq ook niet.

## Beginnen zonder de sleutel

Op een nieuwe telefoon vraagt Veloq om de herstelsleutel als hij een verzegelde back-up vindt. Heb je de sleutel niet, kies dan **Ik heb deze sleutel niet** en dan **Zonder starten**. Veloq begint met een lege bibliotheek en er wordt niets verwijderd. Activiteiten komen terug uit intervals.icu en de andere bronnen die je verbindt. Bewerkingen, sectienamen en instellingen die alleen die back-up bevatte niet. De back-up blijft waar hij is, dus een sleutel die je later vindt kan hem nog vanuit Instellingen openen.
