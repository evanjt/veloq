---
title: File che Veloq legge e scrive
description: Il formato di un'esportazione della libreria, come Veloq distingue un archivio dall'altro, cosa contiene un'esportazione GPX o FIT, e quali file di back-up accetta un ripristino.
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

Questa pagina è un riferimento. Elenca cosa contiene ogni file che Veloq crea, così tu o uno script potete aprirne uno senza l'app. Come vengono cifrati i file sigillati è in [Come si sigillano i back-up](../how-backups-are-sealed/).

## Un'esportazione della libreria

La crei sotto **{{label backup.title}}**, in **{{label backup.sectionExport}}**, con **{{label backup.exportBackup}}**. Chiede una di due forme:

- **{{label backup.exportEncrypted}}**, la forma da tenere: gli stessi oggetti sigillati che contiene una destinazione di back-up, in un unico zip. Si apre in Veloq su un altro telefono, o con la chiave di recupero su un computer.
- **{{label backup.exportDecrypted}}**: file aperti. Chiunque abbia lo zip può leggere i tuoi allenamenti.

Le attività non vengono accorciate dall'impostazione di casa in nessuna delle due forme, e il `library.json` di un'esportazione non cifrata lo dice quando l'impostazione è attiva. Ogni attività che la libreria contiene è elencata, comprese quelle arrivate da Health Connect o Apple Health, a meno che l'esportazione non sia stata ristretta per data o sport.

### Non cifrata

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

L'indice è l'ultima voce scritta, quindi elenca ciò che l'archivio contiene. Un'attività senza campioni non ha un file FIT. Le tabelle derivate, di identità o di dispositivo vengono lasciate fuori, quindi la chiave privata di un computer collegato non è mai nel file. Quale tabella va dove si legge dalla dichiarazione delle tabelle del motore stesso e non è elencato qui.

### Cifrata

Uno zip di voci memorizzate, non compresse. Contiene il record sigillato, un file sigillato per ogni mese di attività, l'elenco sigillato dei mesi, e i file di benessere e attività. Non ha un `library.json`, niente al suo interno è leggibile, e serve la chiave di recupero per crearlo.

### Come le distingue Veloq

Veloq legge l'elenco dello zip e mai il suo nome:

| L'elenco contiene | È |
|---|---|
| `library.json` | Un'esportazione della libreria non cifrata |
| Una voce che finisce in `.sealed` | Un'esportazione della libreria cifrata |
| Esattamente una voce, `record.json` | Un back-up del record |
| Un solo file che inizia con `VQSEALED` e non è uno zip | Un record sigillato |
| Qualsiasi altra cosa | Registrazioni, lette dall'importazione di file |

Un'attività è memorizzata con la chiave con cui è stata esportata, quindi importare lo stesso archivio due volte la seconda volta non memorizza niente. Un file che contiene righe che nessuno ha dichiarato non scrive niente: si rileggono solo le tabelle che il motore nomina.

## Un'attività, un percorso o una sezione

Ogni pagina ha un'esportazione. Un'attività dà GPX e FIT, un percorso o una sezione dà GPX e un percorso FIT (course). Una sessione di forza dà anche JSON e CSV.

- **GPX** è GPX 1.1. Latitudine e longitudine hanno sei decimali e la quota è scritta dove è disponibile. I punti non portano un orario proprio. L'inizio dell'attività è nei metadati del file, e l'ora dell'esportazione è nella sua descrizione.
- **FIT** da un'attività è il file originale quando Veloq ne ha uno che ha superato il suo controllo e il taglio di casa non ha accorciato il tracciato, con i messaggi che descrivono te o il tuo orologio tolti: profilo utente, zone e impostazioni. I numeri di serie e quelli dei sensori sono azzerati. Registrazioni, giri, sessioni e campi sviluppatore restano come scritti. Altrimenti viene ricostruito dalle righe memorizzate. L'originale tenuto, con ogni messaggio, sta nelle esportazioni della libreria, cifrate e non.

Un originale tenuto non contiene le modifiche che fai in Veloq, come un nuovo nome o uno sport diverso. La riga FIT nel foglio di esportazione dice quale file otterrai, prima che tu condivida.
- Un **percorso FIT (course)** da un percorso o da una sezione contiene la linea, con un punto di Start e uno di Finish.

Su un iPhone il file va al foglio di condivisione. Su Android scegli Condividi o Salva sul dispositivo.

## File di back-up che un ripristino accetta

| Estensione | Cos'è | Riconosciuto dai primi byte |
|---|---|---|
| `.sealed` | Un record sigillato, il back-up attuale | Le lettere `VQSEALED` |
| `.zip` | Un back-up del record in chiaro della release precedente, ancora letto | Un'intestazione zip |
| `.veloq` | Il back-up più vecchio, un file JSON di impostazioni | Una `{` |
| `.veloqdb` | Una copia del database, convertita al ripristino | L'intestazione SQLite |

Un singolo file ripristinato da solo porta nomi, sezioni e impostazioni. Le attività arrivano dai file accanto, quindi configura la destinazione da cui viene, sotto **{{label backup.sectionDestinations}}**, poi ripristinalo tramite **{{label backup.history}}**, per riaverle.

Un file `.veloqdb` è una copia del database, e le sue attività non fanno parte del ripristino. Con intervals.icu collegato si scaricano di nuovo da lì, quindi tieni il file finché non sono tornate. Senza intervals.icu non vengono portate dentro per niente, e il ripristino lo dice.

## File in blocco su un collegamento

Il motore può anche scrivere uno zip con un file GPX per ogni attività, uno zip con un file FIT per ogni attività, e un CSV con una riga per ogni attività. Il foglio di esportazione dell'app offre le due forme qui sopra e nessuna di queste. Gli zip GPX e FIT applicano il taglio di casa come fa un'esportazione singola.
