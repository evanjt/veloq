---
title: En hjemmeservers certifikat
description: Hvorfor en WebDAV- eller Nextcloud-server derhjemme kan fejle forbindelsestesten, og hvordan du stoler på dens certifikat på din telefon.
sidebar:
  order: 11
translatedFrom: 5d1c96b637075478f3e48224be471f5843fab8d8
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

En WebDAV- eller Nextcloud-server, du kører derhjemme, kan bruge et certifikat, som din telefon ikke stoler på. Dens autoritet er en, telefonen aldrig har fået. Når det sker, siger **Test connection**:

> This server's certificate is not trusted by this phone.

Du har to veje forbi det. Brug et certifikat fra en offentlig autoritet, som ikke kræver noget installeret. Eller installér certifikatet fra den autoritet, der underskrev din servers certifikat, på telefonen, som herunder.

## På Android

1. Kopiér autoritetens certifikatfil over på telefonen.
2. Åbn **Settings**, derefter **Security**, derefter **Encryption and credentials**.
3. Vælg **Install a certificate**, derefter **CA certificate**, og vælg filen.

Android stoler på en autoritet installeret på denne måde til din backupserver. Den stoler aldrig på den til Veloqs egne tjenester, så en autoritet på telefonen kan ikke læse trafikken mellem appen og intervals.icu eller veloq.fit.

## På iPhone

1. Installér den profil, der rummer autoritetens certifikat. Åbn filen på telefonen og følg anvisningerne.
2. Åbn **Settings**, derefter **General**, derefter **About**, derefter **Certificate Trust Settings**, og slå autoriteten til dér.

## Test så igen

Tryk på **Test connection** i WebDAV-formularen. Hvis den stadig melder om certifikatet, er autoriteten ikke den, der underskrev serverens certifikat, eller også blev profilen eller filen ikke installeret.
