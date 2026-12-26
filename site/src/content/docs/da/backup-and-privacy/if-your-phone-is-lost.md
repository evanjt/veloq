---
title: Hvis din telefon er væk
description: Hvad du skal lukke ned, og i hvilken rækkefølge, når en telefon med dit bibliotek på er mistet eller stjålet.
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

Gør det i rækkefølge. Hvert trin lukker ude et sted, som den mistede telefon stadig kan nå. Selve telefonen kommer først, fordi kun platformen kan nå den.

## I rækkefølge

1. **Lås eller slet telefonen.** Brug Find My på en iPhone eller Find My Device på Android. Når telefonen slettes, forsvinder Veloq og biblioteket på den.
2. **Fjern Veloq i indstillingerne i intervals.icu.** Telefonen kan læse din konto, indtil du gør det. Dine aktiviteter bliver i intervals.icu, urørt.
3. **Skift adgangskoden på din WebDAV-server.** Spring over, hvis du ikke tog backup til en WebDAV-server. Automatisk backup gemmer loginet på telefonen.
4. **Fjern Veloq fra din Google-konto.** Spring over, hvis du ikke tog backup til Google Drev. Backups, der allerede er skrevet, bliver liggende i dit Drev, indtil du sletter dem.
5. **Slet Garmin-nøglen hos Garmin.** Spring over, hvis du ikke loggede ind på Garmin med en nøgle. Nøglen ligger på telefonen.
6. **Fjern den gamle telefon på hver computer.** Åbn enhedslisten i [Connect](../../connect/linking-a-computer/) på hver computer, der var forbundet, og fjern telefonen dér.
7. **Gendan på den nye telefon.** Log ind og følg derefter [Flyt til en anden telefon](../moving-phones/). Gendan, når den mistede telefon ikke længere kan skrive til din backup.
8. **Udskift gendannelsesnøglen, hvis den lå på den mistede telefon.** Lav en ny nøgle efter gendannelsen. Backups bruger den gamle nøgle, indtil den nye er gemt. En fil, du har eksporteret eller kopieret andetsteds hen, kan stadig åbnes med den gamle nøgle.

## Hvad der ikke kan fortrydes

Ingen kan række ind i en mistet telefon udefra. Veloq kan ikke slette den, låse den eller stoppe den herfra. Trinnene ovenfor lukker ude det, telefonen kan nå. De fjerner ikke det, telefonen allerede rummer.

Hvis gendannelsesnøglen kun lå på den mistede telefon, kan ingen åbne de backups, den har forseglet. Veloq heller ikke.

## Start uden nøglen

På en ny telefon beder Veloq om gendannelsesnøglen, når den finder en forseglet backup. Har du ikke nøglen, så vælg **Jeg har ikke denne nøgle** og derefter **Start uden den**. Veloq begynder med et tomt bibliotek, og intet bliver slettet. Aktiviteterne kommer tilbage fra intervals.icu og de andre kilder, du forbinder. Det gør redigeringer, strækningsnavne og indstillinger, som kun den backup rummede, ikke. Backuppen bliver, hvor den er, så en nøgle, du finder senere, stadig kan åbne den fra Indstillinger.
