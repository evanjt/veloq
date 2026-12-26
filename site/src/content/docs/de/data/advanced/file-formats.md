---
title: Dateien, die Veloq liest und schreibt
description: Der Aufbau eines Bibliotheksexports, woran Veloq ein Archiv vom anderen unterscheidet, was ein GPX- oder FIT-Export enthält und welche Backup-Dateien eine Wiederherstellung annimmt.
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Diese Seite ist ein Nachschlagewerk. Sie listet auf, was jede Datei von Veloq enthält, damit du oder ein Skript sie ohne die App öffnen kannst. Wie die versiegelten Dateien verschlüsselt sind, steht unter [Wie Backups versiegelt werden](../how-backups-are-sealed/).

## Ein Bibliotheksexport

Du erstellst ihn unter **{{label backup.title}}**, in **{{label backup.sectionExport}}**, mit **{{label backup.exportBackup}}**. Er fragt nach einer von zwei Formen:

- **{{label backup.exportEncrypted}}**, die Form zum Aufbewahren: dieselben versiegelten Objekte, die ein Backup-Ziel enthält, in einer Zip-Datei. Sie öffnet sich in Veloq auf einem anderen Telefon oder mit dem Wiederherstellungsschlüssel auf einem Computer.
- **{{label backup.exportDecrypted}}**: offene Dateien. Wer die Zip-Datei hat, kann dein Training lesen.

In keiner der beiden Formen werden Aktivitäten durch die Heim-Einstellung beschnitten, und die `library.json` eines unverschlüsselten Exports sagt das, wenn die Einstellung eingeschaltet ist. Jede Aktivität, die die Bibliothek enthält, ist aufgeführt, auch die aus Health Connect oder Apple Health, es sei denn, der Export wurde nach Datum oder Sportart eingegrenzt.

### Unverschlüsselt

```text
library.json                       the index: format, schema version, options and the activities
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the activity's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for an activity that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same activity, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

Der Index ist der zuletzt geschriebene Eintrag, deshalb listet er auf, was das Archiv enthält. Eine Aktivität ohne Messwerte hat keine FIT-Datei. Abgeleitete Tabellen sowie Identitäts- und Gerätetabellen bleiben draußen, damit der private Schlüssel eines verknüpften Computers nie in der Datei steckt. Welche Tabelle wohin gehört, wird aus der eigenen Tabellendeklaration der Engine gelesen und steht hier nicht.

### Verschlüsselt

Eine Zip-Datei mit gespeicherten, nicht komprimierten Einträgen. Sie enthält den versiegelten Datensatz, eine versiegelte Datei für jeden Monat mit Aktivitäten, die versiegelte Liste der Monate sowie die Wellness- und Aktivitätsdateien. Sie hat keine `library.json`, nichts darin ist lesbar, und zum Erstellen braucht sie den Wiederherstellungsschlüssel.

### Woran Veloq sie unterscheidet

Veloq liest das Inhaltsverzeichnis der Zip-Datei und nie ihren Namen:

| Das Verzeichnis enthält | Es ist |
|---|---|
| `library.json` | Ein unverschlüsselter Bibliotheksexport |
| Einen Eintrag, der auf `.sealed` endet | Ein verschlüsselter Bibliotheksexport |
| Genau einen Eintrag, `record.json` | Ein Datensatz-Backup |
| Eine einzelne Datei, die mit `VQSEALED` beginnt und keine Zip-Datei ist | Ein versiegelter Datensatz |
| Alles andere | Aufzeichnungen, gelesen vom Dateiimport |

Eine Aktivität wird unter dem Schlüssel gespeichert, mit dem sie exportiert wurde. Importierst du dasselbe Archiv zweimal, wird beim zweiten Mal nichts gespeichert. Eine Datei mit Zeilen, die niemand deklariert hat, schreibt nichts: Es werden nur die Tabellen zurückgelesen, die die Engine benennt.

## Eine Aktivität, eine Route oder ein Abschnitt

Jede Seite hat einen Export. Eine Aktivität liefert GPX und FIT, eine Route oder ein Abschnitt liefert GPX und einen FIT-Kurs. Eine Krafteinheit liefert zusätzlich JSON und CSV.

- **GPX** ist GPX 1.1. Breiten- und Längengrad haben sechs Nachkommastellen, und die Höhe wird geschrieben, wo sie vorliegt. Die Punkte tragen keine eigene Zeit. Der Start der Aktivität steht in den Metadaten der Datei, und der Zeitpunkt des Exports in ihrer Beschreibung.
- **FIT** aus einer Aktivität ist die Originaldatei, wenn Veloq eine hat, die ihre Prüfung bestanden hat und die der Heim-Beschnitt nicht gekürzt hat. Die Nachrichten, die dich oder deine Uhr beschreiben, sind herausgenommen: Nutzerprofil, Zonen und Einstellungen. Seriennummern und Sensornummern sind geschwärzt. Die Datensätze, Runden, Sitzungen und Entwicklerfelder bleiben, wie sie geschrieben wurden. Sonst wird sie aus den gespeicherten Zeilen neu aufgebaut. Das behaltene Original selbst, mit allen Nachrichten, steckt in den unverschlüsselten und verschlüsselten Bibliotheksexporten.

Ein behaltenes Original enthält keine Änderungen, die du in Veloq machst, etwa einen neuen Namen oder eine andere Sportart. Die FIT-Zeile im Exportblatt sagt, welche Datei du bekommst, bevor du teilst.
- Ein **FIT-Kurs** aus einer Route oder einem Abschnitt enthält die Linie, mit einem Start- und einem Zielpunkt.

Auf dem iPhone geht die Datei ins Teilen-Blatt. Auf Android wählst du Teilen oder Auf dem Gerät speichern.

## Backup-Dateien, die eine Wiederherstellung annimmt

| Endung | Was es ist | Erkannt an den ersten Bytes |
|---|---|---|
| `.sealed` | Ein versiegelter Datensatz, das aktuelle Backup | Die Buchstaben `VQSEALED` |
| `.zip` | Ein einfaches Datensatz-Backup der vorigen Version, wird weiter gelesen | Ein Zip-Header |
| `.veloq` | Das älteste Backup, eine JSON-Einstellungsdatei | Ein `{` |
| `.veloqdb` | Eine Kopie der Datenbank, wird bei der Wiederherstellung umgewandelt | Der SQLite-Header |

Eine einzelne Datei, für sich wiederhergestellt, bringt Namen, Abschnitte und Einstellungen. Die Aktivitäten kommen aus den Dateien daneben, richte also das Ziel, von dem sie stammt, unter **{{label backup.sectionDestinations}}** ein und stelle sie dann über **{{label backup.history}}** wieder her, um sie zurückzubekommen.

Eine `.veloqdb`-Datei ist eine Kopie der Datenbank, und ihre Aktivitäten sind nicht Teil der Wiederherstellung. Ist intervals.icu verbunden, werden sie von dort neu geladen. Behalte die Datei also, bis sie wieder da sind. Ohne intervals.icu werden sie gar nicht übernommen, und die Wiederherstellung sagt das.

## Sammeldateien über eine Verknüpfung

Die Engine kann außerdem eine Zip-Datei mit einer GPX-Datei je Aktivität, eine Zip-Datei mit einer FIT-Datei je Aktivität und eine CSV mit einer Zeile je Aktivität schreiben. Das Exportblatt der App bietet die beiden Formen oben an und keine davon. Die GPX- und FIT-Zips wenden den Heim-Beschnitt an wie ein Einzelexport.
