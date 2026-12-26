---
title: Import und Export auf einem Computer
description: "Zieh einen Ordner mit alten Aktivitäten auf die Seite oder hol die ganze Bibliothek heraus: Das Telefon erledigt die Arbeit, du bestätigst."
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

Die Seite kann Dateien in deine Bibliothek bringen und die Bibliothek herausholen. Das Telefon speichert und schreibt. Auf der Seite wählst du aus und schaust zu.

Lass Veloq auf dem Telefon die ganze Zeit offen und im Vordergrund. Eine Übertragung ist ein Schreibvorgang, und das Telefon verweigert Schreibvorgänge, solange es gesperrt ist oder die App im Hintergrund läuft.

## Import

Öffne **Bibliothek**, dann **Import**, oder zieh Dateien an eine beliebige Stelle der Seite.

{{walk connect-import}}

Die Seite nimmt FIT-, GPX- und TCX-Dateien, Ordner davon sowie dieselben Archive und komprimierten Dateien, die das Telefon öffnet (ZIP, 7z, TAR, gzip, bzip2, xz und Zstandard), auch einen Export von einem anderen Dienst. In einem Ordner wird nach Aktivitätsdateien gesucht, und die CSV- und JSON-Listen, die ein Export neben seinen Aktivitäten ablegt, kommen mit, sodass jede Aktivität den Namen behält, den der Export ihr gegeben hat. Ein Veloq-Bibliotheksexport wird ganz wiederhergestellt. Das ersetzt Einstellungen und Namen auf dem Telefon, daher braucht die Verbindung neben dem Recht zum Importieren auch das Recht zum Bearbeiten, und die Wiederherstellung steht als eine Änderung unter dem Computer.

1. Zieh die Dateien hinein. Sie kommen in die Warteschlange, und noch wird nichts gesendet.
2. Drücke **Starten**. Die Seite prüft, welche Dateien das Telefon schon hat, und sendet nur den Rest.
3. Das Telefon scannt sie und zeigt, was es gefunden hat: neue Aktivitäten, solche, die zu einer vorhandenen Aktivität etwas hinzufügen, solche, die schon da sind, Dateien ohne Aktivität darin und Dateien, die nicht gelesen werden konnten. Eine Datei, die beim Ablegen doppelt dabei ist, wird einmal gezählt, und ihre zweite Kopie wird als Kopie gezählt, nie als schon vorhanden.
4. Lies die Vorschau. Drücke **Importieren**, um sie zu speichern, oder geh weg, dann wird nichts gespeichert.
5. Das Ergebnis listet jede Datei als gespeichert, gespeichert neben einem möglichen Duplikat, als Datei ohne Aktivität oder als fehlgeschlagen mit dem Grund des Telefons. Überwachungs- und Schlafdateien einer Uhr enthalten keine Aktivität, deshalb zählen sie nie als Fehler. **Hinzugefügte Aktivitäten öffnen** bringt dich zu ihnen.

Bricht die Verbindung mittendrin ab, geht es dort weiter, wo es aufgehört hat. Ein Import, der halb gesendet liegen bleibt, wird nach einem Tag verworfen.

### Wenn die Seite sagt, dass sie nicht importieren kann

Ein Browser, der ohne das Import-Recht verknüpft wurde, sagt **{{label connectPage.import.noRightTitle}}**, und Dateien abzulegen bewirkt nichts.

{{walk connect-import-no-right}}

Rechte werden auf dem Telefon vergeben, wenn der Browser sich verknüpft. Verknüpfe ihn also erneut und erlaube Importe. Siehe [Einen Computer verknüpfen](../linking-a-computer/).

### Was hier nicht hineinkommt

Ein versiegeltes Veloq-Backup stellt eine ganze Bibliothek wieder her, deshalb wird es auf dem Telefon unter Backup & Wiederherstellung geöffnet, nie hier. Eine Krafteinheit kommt für sich herein, als gespeichertes Workout oder als abgeschlossene Einheit.

## Export

Öffne **Bibliothek**, dann **Export**.

{{walk connect-export}}

Wähle eine Form:

| Form | Was sie enthält |
|---|---|
| **{{label connectPage.export.encrypted}}** | Dieselben versiegelten Objekte wie ein Backup. Zum Öffnen brauchst du deinen Wiederherstellungsschlüssel. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, Tabellen und für jede Aktivität einen Ordner mit ihren Daten, der FIT-Datei und dem Original. |
| **{{label connectPage.export.gpx}}** | Eine GPX-Datei für jede Aktivität, die eine Strecke hat. |
| **{{label connectPage.export.fit}}** | Eine FIT-Datei für jede Aktivität, die Messwerte hat. |
| **{{label connectPage.export.table}}** | Eine Zeile pro Aktivität, als CSV. |

Wähle einen Zeitraum und Sportarten, oder komm aus einer Auswahl unter Aktivitäten, um nur diese zu exportieren. Die Seite zeigt die geschätzte Größe. Drücke **{{label connectPage.export.build}}** und wähle, wo gespeichert werden soll.

GPX- und FIT-Dateien lassen den Teil jeder Strecke in der Nähe deines Zuhauses weg, wie auf dem Telefon eingestellt. Das offene Archiv tut das nicht: Es enthält deine Strecken ungekürzt und den Standort deines Zuhauses, halte diese Datei also privat. Wie du den Radius einstellst, steht im [Backup-Thema](../../backup-and-privacy/leaving-home-out/).

### Grenzen, die du kennen solltest

Ein Export umfasst höchstens {{fact import.exportMaxGiB}} GiB. Eine größere Bibliothek wird gebaut und dann abgelehnt, exportiere sie also nach Zeitraum und füge die Teile selbst zusammen. Das Telefon macht pro verknüpftem Gerät einen Export auf einmal und lehnt ab, wenn sein eigener Speicher fast voll ist.

Wo der Browser direkt auf die Festplatte speichern kann, wird das Archiv dorthin gestreamt. In anderen wird es zuerst im Arbeitsspeicher gehalten, in den eine große Bibliothek vielleicht nicht passt.
