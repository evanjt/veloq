---
title: Bestanden die Veloq leest en schrijft
description: De opbouw van een bibliotheekexport, hoe Veloq het ene archief van het andere onderscheidt, wat een GPX- of FIT-export bevat en welke back-upbestanden een herstel accepteert.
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

Deze pagina is een naslagwerk. Ze somt op wat elk bestand dat Veloq maakt bevat, zodat jij of een script er een kan openen zonder de app. Hoe de verzegelde bestanden zijn versleuteld staat op [Hoe back-ups worden verzegeld](../how-backups-are-sealed/).

## Een bibliotheekexport

Je maakt er een onder **{{label backup.title}}**, bij **{{label backup.sectionExport}}**, met **{{label backup.exportBackup}}**. Hij vraagt om een van twee vormen:

- **{{label backup.exportEncrypted}}**, de vorm om te bewaren: dezelfde verzegelde objecten die een back-upbestemming bevat, in één zip. Hij opent in Veloq op een andere telefoon, of met de herstelsleutel op een computer.
- **{{label backup.exportDecrypted}}**: open bestanden. Iedereen die de zip heeft kan je training lezen.

Activiteiten worden in geen van beide vormen bijgesneden door de thuisinstelling, en de `library.json` van een ontsleutelde export zegt dat als de instelling aanstaat. Elke activiteit die de bibliotheek bevat staat erin, ook die uit Health Connect of Apple Gezondheid, tenzij de export is beperkt op datum of sport.

### Ontsleuteld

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

De index is het laatste item dat wordt geschreven, dus hij somt op wat het archief bevat. Een activiteit zonder samples heeft geen FIT-bestand. Tabellen die afgeleid zijn en identiteits- of apparaattabellen blijven weg, dus de privésleutel van een gekoppelde computer staat nooit in het bestand. Welke tabel waar komt wordt gelezen uit de eigen tabeldeclaratie van de engine en staat hier niet.

### Versleuteld

Eén zip met opgeslagen, niet gecomprimeerde items. Hij bevat het verzegelde record, één verzegeld bestand per maand aan activiteiten, de verzegelde lijst met maanden en de welzijns- en activiteitsbestanden. Hij heeft geen `library.json`, niets erin is leesbaar en om hem te maken is de herstelsleutel nodig.

### Hoe Veloq ze onderscheidt

Veloq leest de inhoudsopgave van de zip en nooit zijn naam:

| De inhoudsopgave bevat | Het is |
|---|---|
| `library.json` | Een ontsleutelde bibliotheekexport |
| Een item dat op `.sealed` eindigt | Een versleutelde bibliotheekexport |
| Precies één item, `record.json` | Een recordback-up |
| Eén bestand dat met `VQSEALED` begint en geen zip is | Een verzegeld record |
| Al het andere | Opnames, gelezen door de bestandsimport |

Een activiteit wordt opgeslagen onder de sleutel waarmee ze is geëxporteerd, dus hetzelfde archief twee keer importeren slaat de tweede keer niets op. Een bestand met rijen die niemand heeft gedeclareerd schrijft niets: alleen de tabellen die de engine noemt worden teruggelezen.

## Eén activiteit, route of sectie

Elke pagina heeft een export. Een activiteit geeft GPX en FIT, een route of sectie geeft GPX en een FIT-parcours. Een krachttraining geeft ook JSON en CSV.

- **GPX** is GPX 1.1. Breedte- en lengtegraad hebben zes decimalen en hoogte wordt geschreven waar die bekend is. De punten hebben zelf geen tijd. De start van de activiteit staat in de metadata van het bestand, en het tijdstip van de export in de beschrijving.
- **FIT** van een activiteit is het originele bestand als Veloq er een heeft dat zijn controle doorstond en de thuisinstelling de track niet heeft bijgesneden, met de berichten die jou of je horloge beschrijven eruit gehaald: gebruikersprofiel, zones en instellingen. Serienummers en sensornummers worden leeggemaakt. De records, rondes, sessies en ontwikkelaarsvelden blijven zoals geschreven. Anders wordt het herbouwd uit de opgeslagen rijen. Het bewaarde origineel zelf, met elk bericht, zit in de ontsleutelde en versleutelde bibliotheekexports.

Een bewaard origineel bevat geen bewerkingen die je in Veloq maakt, zoals een nieuwe naam of een andere sport. De FIT-regel op het exportblad zegt welk bestand je krijgt, voordat je deelt.
- Een **FIT-parcours** van een route of sectie bevat de lijn, met een Start- en een Finishpunt.

Op een iPhone gaat het bestand naar het deelblad. Op Android kies je Delen of Opslaan op apparaat.

## Back-upbestanden die een herstel accepteert

| Extensie | Wat het is | Herkend aan de eerste bytes |
|---|---|---|
| `.sealed` | Een verzegeld record, de huidige back-up | De letters `VQSEALED` |
| `.zip` | Een gewone recordback-up van de vorige release, nog steeds gelezen | Een zipheader |
| `.veloq` | De oudste back-up, een JSON-instellingenbestand | Een `{` |
| `.veloqdb` | Een kopie van de database, bij het herstel omgezet | De SQLite-header |

Een enkel bestand dat je los herstelt brengt namen, secties en instellingen terug. Activiteiten komen uit de bestanden ernaast, dus stel de bestemming waar het vandaan kwam in onder **{{label backup.sectionDestinations}}** en herstel het dan via **{{label backup.history}}**, om ze terug te krijgen.

Een `.veloqdb`-bestand is een kopie van de database, en de activiteiten erin zitten niet in het herstel. Met intervals.icu gekoppeld worden ze er opnieuw van gedownload, dus bewaar het bestand tot ze terug zijn. Zonder intervals.icu worden ze helemaal niet binnengehaald, en het herstel zegt dat.

## Bulkbestanden via een link

De engine kan ook een zip schrijven met één GPX-bestand per activiteit, een zip met één FIT-bestand per activiteit en één CSV met een rij per activiteit. Het exportblad van de app biedt de twee vormen hierboven en geen van deze. De GPX- en FIT-zips passen de thuisinstelling toe zoals een enkele export dat doet.
