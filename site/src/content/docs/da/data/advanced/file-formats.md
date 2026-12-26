---
title: Filer, Veloq læser og skriver
description: Opbygningen af en bibliotekseksport, hvordan Veloq skelner ét arkiv fra et andet, hvad en GPX- eller FIT-eksport rummer, og hvilke backupfiler en gendannelse accepterer.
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

Denne side er en reference. Den lister, hvad hver fil, Veloq laver, rummer, så du eller et script kan åbne en uden appen. Hvordan de forseglede filer krypteres, står under [Sådan forsegles backups](../how-backups-are-sealed/).

## En bibliotekseksport

Du laver en under **{{label backup.title}}**, i **{{label backup.sectionExport}}**, med **{{label backup.exportBackup}}**. Den spørger efter én af to former:

- **{{label backup.exportEncrypted}}**, den form, der skal gemmes: de samme forseglede objekter, en backupdestination rummer, i én zip. Den åbner i Veloq på en anden telefon eller med gendannelsesnøglen på en computer.
- **{{label backup.exportDecrypted}}**: åbne filer. Enhver, der har zippen, kan læse din træning.

Aktiviteter trimmes ikke af hjemmeindstillingen i nogen af formerne, og en ukrypteret eksports `library.json` siger det, når indstillingen er slået til. Hver aktivitet, biblioteket har, står på listen, også dem, der kom fra Health Connect eller Apple Health, medmindre eksporten blev snævret ind efter dato eller sport.

### Ukrypteret

```text
library.json                       indekset: format, skemaversion, valg og aktiviteterne
record.json                        navne, strækninger og indstillinger, som en backup skriver dem
tables/<name>.jsonl                en tabel af hele biblioteket, én JSON-række pr. linje
tables/<name>.bin                  de binære kolonner i den tabel
rides/<key>/streams.bin            aktivitetens gemte strømme
rides/<key>/activity.fit           en FIT-fil genopbygget ud fra dem, for en aktivitet med målinger
rides/<key>/original.<ext>         filen, som den blev importeret eller hentet: fit, gpx eller tcx
rides/<key>/original-<n>.<ext>     yderligere filer gemt for den samme aktivitet, nummereret fra 1
rides/<key>/tables/<name>.jsonl    svømmelængder, styrkesæt og lignende
```

Indekset er den sidste post, der skrives, så det lister, hvad arkivet rummer. En aktivitet uden målinger har ingen FIT-fil. Tabeller, der er afledte, identitets- eller enhedstabeller, udelades, så den private nøgle til en koblet computer aldrig står i filen. Hvilken tabel der går hvor, læses fra motorens egen tabeldeklaration og er ikke listet her.

### Krypteret

Én zip af gemte, ikke komprimerede poster. Den rummer den forseglede post, én forseglet fil for hver måneds aktiviteter, den forseglede liste over måneder og wellness- og aktivitetsfilerne. Den har ingen `library.json`, intet kan læses i den, og den kræver gendannelsesnøglen for at blive lavet.

### Hvordan Veloq skelner dem

Veloq læser zippens indholdsfortegnelse og aldrig dens navn:

| Fortegnelsen rummer | Det er |
|---|---|
| `library.json` | En ukrypteret bibliotekseksport |
| En post, der ender på `.sealed` | En krypteret bibliotekseksport |
| Præcis én post, `record.json` | En postbackup |
| En enkelt fil, der starter med `VQSEALED`, og som ikke er en zip | En forseglet post |
| Alt andet | Optagelser, læst af filimporten |

En aktivitet gemmes under den nøgle, den blev eksporteret med, så import af det samme arkiv to gange gemmer intet anden gang. En fil med rækker, ingen har deklareret, skriver intet: kun de tabeller, motoren nævner, læses tilbage.

## Én aktivitet, rute eller strækning

Hver side har en eksport. En aktivitet giver GPX og FIT, en rute eller strækning giver GPX og et FIT-forløb. Et styrkepas giver også JSON og CSV.

- **GPX** er GPX 1.1. Breddegrad og længdegrad har seks decimaler, og højde skrives, hvor den er gemt. Punkterne har ikke noget eget tidspunkt. Aktivitetens start står i filens metadata, og eksportens tidspunkt står i dens beskrivelse.
- **FIT** fra en aktivitet er den originale fil, når Veloq har en, der bestod sit tjek, og hjemmetrimningen ikke klippede sporet, med de beskeder, der beskriver dig eller dit ur, taget ud: brugerprofil, zoner og indstillinger. Serienumre og sensornumre blankes. Posterne, runderne, sessionerne og udviklerfelterne står, som de blev skrevet. Ellers genopbygges den fra de gemte rækker. Selve den gemte original, med hver besked, står i de ukrypterede og krypterede bibliotekseksporter.

En gemt original rummer ikke redigeringer, du laver i Veloq, som et nyt navn eller en anden sport. FIT-linjen på eksportarket siger, hvilken fil du får, før du deler.
- Et **FIT-forløb** fra en rute eller en strækning rummer linjen, med et Start- og et Slutpunkt.

På en iPhone går filen til delingsarket. På Android vælger du Del eller Gem på enheden.

## Backupfiler, en gendannelse accepterer

| Endelse | Hvad det er | Kendes på sine første bytes |
|---|---|---|
| `.sealed` | En forseglet post, den nuværende backup | Bogstaverne `VQSEALED` |
| `.zip` | En almindelig postbackup fra den forrige udgivelse, stadig læst | En zip-header |
| `.veloq` | Den ældste backup, en JSON-indstillingsfil | Et `{` |
| `.veloqdb` | En kopi af databasen, omdannet ved gendannelsen | SQLite-headeren |

En enkelt fil, der gendannes alene, bringer navne, strækninger og indstillinger. Aktiviteter kommer fra filerne ved siden af, så sæt den destination op, den kom fra, under **{{label backup.sectionDestinations}}**, og gendan den derefter gennem **{{label backup.history}}**, for at få dem tilbage.

En `.veloqdb`-fil er en kopi af databasen, og dens aktiviteter er ikke med i gendannelsen. Med intervals.icu forbundet hentes de igen derfra, så behold filen, til de er tilbage. Uden intervals.icu bringes de slet ikke ind, og gendannelsen siger det.

## Massefiler over et link

Motoren kan også skrive en zip med én GPX-fil for hver aktivitet, en zip med én FIT-fil for hver aktivitet og én CSV med en række for hver aktivitet. Appens eksportark tilbyder de to former ovenfor og ingen af disse. GPX- og FIT-zippene anvender hjemmetrimningen, som en enkelt eksport gør.
