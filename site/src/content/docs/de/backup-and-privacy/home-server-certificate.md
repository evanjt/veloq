---
title: Das Zertifikat eines Heimservers
description: Warum ein WebDAV- oder Nextcloud-Server zu Hause den Verbindungstest nicht bestehen kann und wie du seinem Zertifikat auf deinem Telefon vertraust.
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

Ein WebDAV- oder Nextcloud-Server bei dir zu Hause kann ein Zertifikat verwenden, dem dein Telefon nicht vertraut. Seine Zertifizierungsstelle ist eine, die das Telefon nie bekommen hat. Dann meldet **Verbindung testen**:

> Dieses Telefon vertraut dem Zertifikat des Servers nicht.

Es gibt zwei Wege daran vorbei. Verwende ein Zertifikat einer öffentlichen Zertifizierungsstelle, dafür muss nichts installiert werden. Oder installiere auf dem Telefon das Zertifikat der Stelle, die das Zertifikat deines Servers signiert hat, wie unten beschrieben.

## Auf Android

1. Kopiere die Zertifikatsdatei der Zertifizierungsstelle auf das Telefon.
2. Öffne **Einstellungen**, dann **Sicherheit**, dann **Verschlüsselung und Anmeldedaten**.
3. Wähle **Zertifikat installieren**, dann **CA-Zertifikat**, und suche die Datei aus.

Android vertraut einer so installierten Zertifizierungsstelle für deinen Backup-Server. Für die eigenen Dienste von Veloq vertraut es ihr nie, deshalb kann eine Stelle auf dem Telefon den Datenverkehr zwischen der App und intervals.icu oder veloq.fit nicht mitlesen.

## Auf dem iPhone

1. Installiere das Profil, das das Zertifikat der Zertifizierungsstelle enthält. Öffne die Datei auf dem Telefon und folge den Anweisungen.
2. Öffne **Einstellungen**, dann **Allgemein**, dann **Info**, dann **Zertifikatsvertrauenseinstellungen**, und schalte die Zertifizierungsstelle dort ein.

## Dann noch einmal testen

Drücke im WebDAV-Formular auf **Verbindung testen**. Meldet es weiterhin das Zertifikat, ist die Zertifizierungsstelle nicht die, die das Zertifikat des Servers signiert hat, oder das Profil oder die Datei wurde nicht installiert.
