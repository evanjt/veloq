---
title: Deine Daten löschen
description: Abmelden, die Bibliothek auf diesem Telefon löschen, und was davon jeweils erhalten bleibt.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Es gibt drei Schritte, und nur der letzte löscht deine Bibliothek.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Nimmt eine Quelle aus der Bibliothek: intervals.icu, einen Garmin-Schlüssel, importierte Dateien oder den Gesundheitsspeicher auf dem Telefon. Jede Aktivität und jeder Wert, die sie mitgebracht hat, bleibt in der Bibliothek und zählt weiter in deinen Abschnitten, Rekorden und der Heatmap. Die Bestätigung nennt, was aufhört, zum Beispiel geplante Workouts, Uploads und Benachrichtigungen, während Veloq geschlossen ist. Wenn du intervals.icu entfernst, kann auch Veloqs Zugriff bei intervals.icu enden, und die Bestätigung sagt das.

## {{label settings.signOut}}

Meldet dich bei der Quelle ab, über die du angemeldet warst. Ist keine andere Quelle verbunden, bleiben deine Aktivitäten, Abschnitte und Einstellungen auf dem Telefon, sodass die erneute Anmeldung mit demselben Konto schnell geht und ohne Netz funktioniert.

Ist eine andere Quelle verbunden, entfernt das Abmelden die Quelle, über die du angemeldet warst, so wie es {{label sources.remove}} tut. Die Bibliothek bleibt bei den anderen geöffnet, und die Bestätigung nennt sie.

## {{label settings.deleteLibrary}}

Meldet dich ab und löscht die Bibliothek auf diesem Telefon. Das lässt sich nicht rückgängig machen. Bevor irgendetwas passiert, zeigt es eine Liste in vier Teilen:

- was zurückkommt, wenn du dich wieder anmeldest, zum Beispiel Aktivitäten von intervals.icu und die darin gefundenen Abschnitte;
- was endgültig gelöscht wird, zum Beispiel deine Änderungen an Aktivitäten, Labels, Schwellenwerten und Zonen, Namen und Bearbeitungen von Abschnitten, die Backup-Einrichtung, der Wiederherstellungsschlüssel für Backups, gekoppelte Sensoren, Krafttrainings und verknüpfte Browser;
- was auf dem Telefon bleibt, nämlich Aktivitäten, die du darauf aufgezeichnet hast;
- Backups, die schon in einem Ordner, auf einem Server, in Google Drive oder iCloud Drive liegen und die das Löschen dort lässt, wo sie sind. Die Liste nennt sie nur, wenn an einem dieser Orte ein Backup liegt.

Lies den mittleren Teil. Er ist der, auf den es ankommt. Wenn du vorher eine Kopie willst, bietet die Bestätigung zuerst ein Backup an und fragt dich danach noch einmal. Liegt schon ein Backup in einem Ordner, auf einem Server, in Google Drive oder iCloud Drive, und du hast deinen Wiederherstellungsschlüssel nicht zur Kontrolle noch einmal eingetippt, bietet die Bestätigung stattdessen zuerst **{{label alerts.disconnectAndClearShowKey}}** an. Sichere den Schlüssel, bevor du löschst, denn das Telefon vergisst ihn, und ein Backup, das woanders liegt, öffnet sich nur mit einer Kopie, die du gesichert hast. Was ein Backup enthält und wohin es geht, siehst du unter **{{label backup.title}}**.

{{walk settings-backup}}

## Was das nicht erreicht

Ein Backup, das du schon in einem Ordner, auf einem Server, in Google Drive oder iCloud Drive abgelegt hast, bleibt dort, wo du es abgelegt hast. Das Abmelden von Google Drive lässt die Backups dort, und Veloq bleibt in den Verbindungen deines Google-Kontos aufgeführt, bis du es dort entfernst. Erst das Entfernen oder das Löschen der versteckten App-Daten in den Einstellungen von Drive löscht die Backups. Lösche sie dort, wo sie liegen.

Wir halten nur wenige Daten: den Anmelde-Proxy und das Push-Token deines Geräts. [Deine Veloq-Daten löschen](/delete-data/) sagt dir, wie du darum bittest, dass sie entfernt werden.
