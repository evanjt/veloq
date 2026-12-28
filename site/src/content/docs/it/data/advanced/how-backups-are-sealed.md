---
title: Come si sigillano i back-up
description: Di cosa è fatto un file di back-up sigillato, quali chiavi lo aprono, quando viene scritta una copia e per quanto tempo ogni destinazione conserva le vecchie.
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Un back-up viene sigillato prima di lasciare il telefono. Questa pagina spiega cosa significa, così puoi giudicarlo da te, e cosa fa Veloq con le copie.

Attivi i back-up, scegli dove vanno e custodisci la chiave di recupero sotto **{{label backup.title}}**, che raggiungi da Impostazioni sotto {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Due chiavi, una chiave dati

Ogni back-up è cifrato con una **chiave dati** casuale, creata una volta per la tua libreria. La chiave dati non viene mai conservata in chiaro. Viene conservata incapsulata, cioè cifrata sotto un'altra chiave, e un back-up può contenere due incapsulamenti:

| Incapsulamento | Lo apre | Creato con |
|---|---|---|
| Recupero | La chiave di recupero che hai digitato o incollato | Argon2id, poi AES-256-GCM |
| Piattaforma | Una chiave casuale che l'account del tuo telefono custodisce per te | HKDF-SHA256, poi AES-256-GCM |

La chiave della piattaforma sta nel Portachiavi di iCloud su un iPhone, e nel Block Store di Google su Android dove è disponibile il back-up con cifratura end-to-end. Esiste perché un ripristino su un telefono nuovo con lo stesso account non richieda di digitare nulla. Veloq la prova prima in silenzio e chiede la chiave di recupero quando non apre il file. Non si può usare su un computer: lì apre solo la chiave di recupero.

Cambiare la chiave di recupero crea una chiave dati completamente nuova, quindi da quel momento la vecchia chiave di recupero non apre nulla di ciò che è stato sigillato. Tutto viene cifrato di nuovo con la chiave nuova e rimandato a ogni destinazione. Un file creato con la vecchia chiave richiede ancora la vecchia chiave.

### La chiave di recupero

Sono 16 byte casuali, mostrati come 26 lettere e cifre (da A a Z e da 2 a 7) in gruppi di quattro con un ultimo gruppo di due. Quando la digiti, spazi, trattini e maiuscole o minuscole vengono ignorati. Viene mostrata dopo che il blocco del telefono conferma che sei tu, con Face ID, Touch ID, l'impronta o il PIN del telefono, se il telefono ha un blocco impostato, e **{{label backup.recoveryKeyChange}}** ne crea una nuova.

Nessun back-up viene scritto o inviato finché la chiave non è salvata, così un back-up non viene mai sigillato con una chiave che non potresti recuperare. Un telefono con il back-up automatico attivo e nessuna chiave salvata mostra **{{label backup.pausedForKey}}** finché non la salvi.

| Hai | Risultato |
|---|---|
| La chiave di recupero e un back-up | Si ripristina su qualsiasi telefono, o si apre su un computer |
| Un vecchio telefono che funziona ancora | Cambia lì la chiave di recupero e rifai il back-up |
| Nessuna chiave di recupero | Non si può aprire con l'incapsulamento di recupero. Nessuno ne tiene una di scorta |

Se un ripristino senza la chiave di recupero si apra con la chiave della piattaforma non è stato ancora provato su dispositivi reali, e questa pagina non lo promette.

## Il file

Un file sigillato è organizzato così:

| Parte | Dimensione | Contiene |
|---|---|---|
| Magic | 8 byte | Le lettere `VQSEALED` |
| Versione del formato | 2 byte | 1 |
| Lunghezza dell'header | 4 byte | Little-endian, fino a 64 KiB |
| Header | quanto dice | JSON: il tipo, le impostazioni di derivazione della chiave, il cifrario, l'id della chiave, gli incapsulamenti, il nonce e la codifica del contenuto |
| Corpo | il resto | Il contenuto, cifrato con AES-256-GCM |

L'intero header è autenticato insieme al corpo, quindi cambiarne un solo campo fa fallire il file prima che si legga un byte. La derivazione della chiave chiede {{fact seal.memoryMiB}} MiB di memoria, {{fact seal.passes}} passate e {{fact seal.lanes}} corsia. Un lettore rifiuta un header che chiede più di {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} passate o {{fact seal.mostLanes}} corsie, perché l'header si legge prima che qualsiasi cosa al suo interno sia verificata. [File che Veloq legge e scrive](../file-formats/) ha il layout a livello di byte di ciò che contiene il corpo.

### Cinque tipi di file

| Tipo | Contiene | Porta gli incapsulamenti |
|---|---|---|
| Record | I tuoi nomi, sezioni e impostazioni | Sì |
| Mese di attività | Un mese di calendario di attività | No |
| Elenco dei mesi | Quali mesi contiene una destinazione | No |
| Benessere | Righe di sonno, frequenza cardiaca a riposo, HRV e peso, più il tuo nome, sesso e data di nascita | No |
| Attività | Le sessioni di forza che hai registrato | No |

Solo il record porta gli incapsulamenti. Gli altri quattro sono cifrati con la stessa chiave dati e la indicano con il suo id, così una destinazione conserva una sola copia degli incapsulamenti e non una per file. La conseguenza è che il record deve stare accanto alle attività: un mese di attività da solo non si può aprire.

Anche i nomi seguono uno schema. Il record è `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Gli altri portano l'id della chiave, scritto in lettere minuscole e cifre: `veloq-pack-<key id>-YYYY-MM.sealed` per un mese, `veloq-packs-<key id>.manifest.sealed` per l'elenco, `veloq-wellness-<key id>.sealed` e `veloq-activity-<key id>.sealed`.

## Cosa contiene un back-up

Scegli tre ambiti sotto **{{label backup.sectionDestinations}}**, in **{{label backup.sectionWhat}}**:

| Ambito | Contiene | Su Android | Su iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Nomi e modifiche delle sezioni, impostazioni | Sempre | Sempre |
| {{label backup.scopeActivity}} | File delle attività, flussi e le cifre calcolate da essi | Attivo | Spento, tranne dove il telefono ha già inviato le attività |
| {{label backup.scopeWellness}} | Sonno, frequenza cardiaca a riposo, HRV, peso | Attivo | Spento |

Sono le impostazioni predefinite, prima che tu scelga. In nessun back-up ci sono mai: credenziali e chiavi, le scelte per Garmin, l'autorizzazione al caricamento, fin dove è stata letta ogni fonte di salute, lo stato di Novità e della scheda di supporto, l'ora dell'ultima sincronizzazione e le coordinate della tua casa per l'esportazione. Il back-up dice solo che una casa era stata impostata e il suo raggio, quindi dopo un ripristino devi impostare di nuovo la casa.

## Quando viene scritta una copia

- Dopo una sincronizzazione e quando l'app va in background, al massimo una volta ogni 24 ore.
- All'apertura dell'app, quando il back-up automatico è attivo e l'ultima copia ha più di 7 giorni, oppure quando una copia è ancora dovuta.
- Alla riconnessione, solo per inviare una copia ancora dovuta.
- Quando attivi **{{label backup.autoBackup}}**, subito.

Non c'è una programmazione notturna: l'app deve essere stata aperta. Ogni copia del record viene poi riletta dalla destinazione e confrontata per dimensione e SHA-256 con quella inviata, e una copia diversa non conta come back-up e viene inviata di nuovo. Un mese di attività viene inviato con un controllo suo. Una destinazione che ha fallito viene ritentata da sola.

## Dove vanno le copie

Ogni esecuzione scrive anche il record sul telefono stesso, sostituendo il precedente. Il back-up del dispositivo di un iPhone porta quel file, quindi un telefono configurato da quel back-up lo trova. Il back-up di Android è spento per Veloq e non porta nulla.

| Destinazione | Contiene | Vecchie copie |
|---|---|---|
| Una cartella | Tutti gli ambiti scelti, tranne una cartella dentro iCloud Drive, che accetta solo nomi, sezioni e impostazioni | Conservate |
| Google Drive (Android) | Tutti gli ambiti scelti, in una cartella nascosta che solo Veloq può aprire | Eliminate |
| iCloud Drive (iPhone) | Solo nomi, sezioni e impostazioni | Eliminate |
| WebDAV, come Nextcloud | Tutti gli ambiti scelti, in una cartella chiamata Veloq | Conservate |

iCloud Drive accetta solo nomi, sezioni e impostazioni. Attivare i dati delle attività o il benessere su un iPhone ferma i back-up su iCloud, dopo un avviso.

Un indirizzo WebDAV può iniziare con `http://` su qualsiasi host. L'app chiede prima al server se risponde su `https://` e passa a quell'indirizzo quando lo fa. Quando risponde solo su `http://`, l'app avvisa che la password viaggia non cifrata. I nuovi back-up sono cifrati prima di lasciare il telefono in entrambi i casi.

### Cosa conserva la pulizia

Google Drive e iCloud Drive sono spazi che non puoi sfogliare nell'app, quindi un back-up al giorno li farebbe crescere senza fine. Dopo ogni esecuzione conservano questo e cancellano il resto:

- le {{fact backup.keepNewest}} copie più recenti;
- la copia più recente di ciascuna delle {{fact backup.keepWeeks}} settimane più recenti che ne contengono una, con le settimane che iniziano di lunedì;
- la copia più recente di ciascuno dei {{fact backup.keepMonths}} mesi più recenti che ne contengono una.

Conta le settimane e i mesi che contengono una copia, non le settimane di calendario, quindi una lunga pausa non ti costa le copie prima e dopo. La copia appena scritta non viene mai cancellata, e un'esecuzione la cui copia non compare nell'elenco non cancella nulla. Cartelle e WebDAV crescono finché non fai ordine tu.

### Vecchie copie in chiaro

La versione precedente scriveva zip non cifrati. Veloq non li cancella per te, perché nulla sul telefono prova quali zip ha scritto lui. Restano sulla destinazione, leggibili da chiunque abbia accesso a quel posto, finché non li elimini. Apri la cronologia dei back-up, scegli una copia in chiaro ed eliminala. Dove la cronologia non offre l'eliminazione, rimuovi il file con l'app della destinazione. Gli zip in chiaro si leggono ancora: un ripristino accetta `.sealed`, `.zip`, il vecchio file di impostazioni `.veloq` e la vecchia copia del database `.veloqdb`.

## Dati di salute

Prima che una copia sigillata che contiene dati di Health Connect o Apple Health vada da qualche parte, l'app chiede una volta per ciascuno dei due, e non invia nulla finché non acconsenti.
