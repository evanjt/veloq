---
title: Het certificaat van een thuisserver
description: Waarom een WebDAV- of Nextcloud-server thuis de verbindingstest kan laten mislukken, en hoe je zijn certificaat op je telefoon vertrouwt.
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

Een WebDAV- of Nextcloud-server die je thuis draait kan een certificaat gebruiken dat je telefoon niet vertrouwt. De autoriteit ervan is er een die de telefoon nooit kreeg. Als dat gebeurt zegt **Verbinding testen**:

> Deze telefoon vertrouwt het certificaat van de server niet.

Je hebt twee manieren eromheen. Gebruik een certificaat van een publieke autoriteit, daar hoeft niets voor geïnstalleerd te worden. Of installeer op de telefoon het certificaat van de autoriteit die het certificaat van je server ondertekende, zoals hieronder.

## Op Android

1. Kopieer het certificaatbestand van de autoriteit naar de telefoon.
2. Open **Instellingen**, dan **Beveiliging**, dan **Versleuteling en inloggegevens**.
3. Kies **Een certificaat installeren**, dan **CA-certificaat**, en kies het bestand.

Android vertrouwt een zo geïnstalleerde autoriteit voor je back-upserver. Hij vertrouwt hem nooit voor de eigen diensten van Veloq, dus een autoriteit op de telefoon kan het verkeer tussen de app en intervals.icu of veloq.fit niet lezen.

## Op iPhone

1. Installeer het profiel dat het certificaat van de autoriteit bevat. Open het bestand op de telefoon en volg de aanwijzingen.
2. Open **Instellingen**, dan **Algemeen**, dan **Info**, dan **Instellingen voor certificaatvertrouwen**, en zet de autoriteit daar aan.

## Test daarna opnieuw

Druk op **Verbinding testen** in het WebDAV-formulier. Meldt hij nog steeds het certificaat, dan is de autoriteit niet degene die het certificaat van de server ondertekende, of is het profiel of bestand niet geïnstalleerd.
