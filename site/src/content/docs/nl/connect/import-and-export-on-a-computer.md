---
title: Importeren en exporteren op een computer
description: Zet een map met oude activiteiten op de pagina, of haal de hele bibliotheek eruit, waarbij de telefoon het werk doet en jij het bevestigt.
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

De pagina kan bestanden in je bibliotheek zetten en de bibliotheek eruit halen. De telefoon doet het opslaan en schrijven. De pagina is waar je kiest en meekijkt.

Houd Veloq op de telefoon open en vooraan zolang beide duren. Een overdracht is een schrijfactie, en de telefoon weigert schrijfacties zolang hij vergrendeld is of op de achtergrond staat.

## Importeren

Open **Bibliotheek**, dan **Importeren**, of zet bestanden ergens op de pagina neer.

{{walk connect-import}}

De pagina neemt FIT-, GPX- en TCX-bestanden aan, mappen ervan, en dezelfde archieven en gecomprimeerde bestanden die de telefoon opent (ZIP, 7z, TAR, gzip, bzip2, xz en Zstandard), ook een export van een andere dienst. In een map wordt naar activiteitenbestanden gezocht, en de CSV- en JSON-lijsten die een export naast zijn activiteiten bewaart gaan mee, zodat elke activiteit de naam houdt die de export gaf. Een Veloq-bibliotheekexport wordt in zijn geheel hersteld. Dat vervangt instellingen en namen op de telefoon, dus de koppeling heeft naast het recht om te importeren ook het recht om te bewerken nodig, en het herstel staat als één wijziging onder de computer.

1. Zet de bestanden neer. Ze komen in de wachtrij, en er wordt nog niets verstuurd.
2. Druk op **Starten**. De pagina controleert welke bestanden de telefoon al heeft en stuurt alleen de rest.
3. De telefoon scant ze en toont wat hij vond: nieuwe activiteiten, activiteiten die aanvullen op een die je hebt, activiteiten die er al zijn, bestanden zonder activiteit erin en bestanden die niet konden worden gelezen. Een bestand dat twee keer in de drop zit wordt eenmaal geteld, en zijn tweede kopie wordt als kopie geteld, nooit als al aanwezig.
4. Lees de voorvertoning. Druk op **Importeren** om ze op te slaan, of ga weg en er wordt niets opgeslagen.
5. Het resultaat toont elk bestand als opgeslagen, opgeslagen naast een mogelijk duplicaat, een bestand zonder activiteit of mislukt met de reden van de telefoon. De monitoring- en slaapbestanden van een horloge hebben geen activiteit erin, dus ze tellen nooit als mislukking. **Toegevoegde activiteiten openen** brengt je ernaartoe.

Valt de koppeling halverwege weg, dan gaat hij verder waar hij stopte. Een import die half is verstuurd wordt na een dag weggegooid.

### Als de pagina zegt dat hij niet kan importeren

Een browser die is gekoppeld zonder het importrecht zegt **{{label connectPage.import.noRightTitle}}**, en een drop doet niets.

{{walk connect-import-no-right}}

Rechten worden op de telefoon gegeven als de browser koppelt, dus koppel hem opnieuw en sta imports toe. Zie [een computer koppelen](../linking-a-computer/).

### Wat hier niet in kan

Een verzegelde Veloq-back-up herstelt een hele bibliotheek, dus hij wordt op de telefoon geopend in Back-up en herstel, nooit hier. Een krachtsessie komt apart binnen, als opgeslagen training of als voltooide sessie.

## Exporteren

Open **Bibliotheek**, dan **Exporteren**.

{{walk connect-export}}

Kies een vorm:

| Vorm | Wat hij bevat |
|---|---|
| **{{label connectPage.export.encrypted}}** | Dezelfde verzegelde objecten als een back-up. Hij heeft je herstelsleutel nodig om te openen. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tabellen en een map voor elke activiteit met zijn gegevens, FIT-bestand en het origineel. |
| **{{label connectPage.export.gpx}}** | Eén GPX-bestand voor elke activiteit die een track heeft. |
| **{{label connectPage.export.fit}}** | Eén FIT-bestand voor elke activiteit die metingen heeft. |
| **{{label connectPage.export.table}}** | Eén rij voor elke activiteit, als CSV. |

Kies een periode en sporten, of kom vanuit een selectie bij Activiteiten om alleen die te exporteren. De pagina toont de geschatte grootte. Druk op **{{label connectPage.export.build}}** en kies waar je opslaat.

GPX- en FIT-bestanden laten het deel van elke track bij thuis weg, zoals op de telefoon ingesteld. Het open archief niet: dat bevat je tracks niet ingekort en je thuislocatie, dus houd dat bestand privé. Het [onderwerp back-up](../../backup-and-privacy/leaving-home-out/) zegt hoe je de straal instelt.

### Grenzen om te kennen

Een export is hooguit {{fact import.exportMaxGiB}} GiB. Een grotere bibliotheek wordt gebouwd en dan geweigerd, dus exporteer hem per periode en voeg de stukken zelf samen. De telefoon maakt één export tegelijk per gekoppeld apparaat, en weigert als zijn eigen opslag bijna vol is.

Waar de browser rechtstreeks naar schijf kan opslaan stroomt het archief daarheen. In andere wordt het eerst in het geheugen gehouden, waar een grote bibliotheek misschien niet in past.
