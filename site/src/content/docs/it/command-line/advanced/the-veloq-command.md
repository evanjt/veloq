---
title: Il comando veloq
description: Ogni sottocomando di veloq, i flag che condividono, come stampa per gli script, i suoi codici di uscita e dove conserva il suo abbinamento.
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---

`veloq` è un comando per un computer collegato al tuo telefono. Fa ciò che fa la pagina Connect, da un terminale, così può stare in uno script. La libreria resta sul telefono, e ogni comando chiede ciò che gli serve.

{{diagram import-from-a-folder}}

## Collegare

`veloq pair` mostra un codice QR nel terminale. Apri **{{label remoteLink.title}}** sul telefono e scansionalo entro {{fact link.pairingSeconds}} secondi. Il telefono chiede cosa può fare il computer prima che qualcosa venga condiviso.

{{walk settings-linked-devices}}

`--scope` elenca cosa chiedere oltre alla lettura, fra `read`, `import`, `edit` e `delete`. Senza, il comando chiede `import`, e la lettura è sempre aggiunta.

L'abbinamento è conservato in un file, un telefono per file. Abbinare di nuovo lo sostituisce. `--state` indica un altro file, quindi due telefoni richiedono due file di stato. `veloq agent --pair` conserva l'abbinamento dell'agente in un file a parte, accanto a questo. Un collegamento scade dopo {{fact link.idleDays}} giorni senza connessione, e ogni connessione lo rinnova.

## I sottocomandi

| Comando | Cosa fa |
|---|---|
| `veloq pair` | Collega questo computer a un telefono. |
| `veloq phones` | Elenca i telefoni che annunciano il collegamento su questa rete, e quello abbinato. `--listen` imposta per quanti secondi restare in ascolto. |
| `veloq import PATH...` | Scansiona i percorsi, invia ciò che manca al telefono, mostra l'anteprima del telefono e chiede conferma. |
| `veloq export --form FORM DIR` | Scrive la libreria in una cartella. |
| `veloq get METHOD [JSON]` | Chiede al telefono una lettura. Un metodo che scrive viene rifiutato. |
| `veloq call METHOD [JSON]` | Chiama qualsiasi metodo, di lettura e di scrittura. |
| `veloq methods` | Elenca ogni metodo, il permesso che richiede e cosa fa. |
| `veloq dash` | La [dashboard da terminale](../the-terminal-dashboard/). |
| `veloq agent` | Un [server per un agente](../giving-an-agent-your-library/), che legge soltanto. `--pair` collega prima l'agente. |
| `veloq connect` | Serve la pagina Connect da questo computer. |
| `veloq relay` | Avvia [un relay tuo](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` e `veloq SUBCOMMAND --help` elencano ogni flag.

### I flag che ogni comando condivide

`--json` stampa un oggetto JSON per riga, `--phone ADDR:PORT` dà l'indirizzo diretto del telefono (o `VELOQ_LINK_PHONE`) da provare prima del relay, `--relay` e `--stun` indicano un relay o un server STUN tuo, `--direct-only` non usa mai il relay, `--state` indica il file di abbinamento, e `--wait-limit` imposta quanti secondi aspettare che il telefono torni. Senza `--wait-limit` il comando aspetta all'infinito.

## Importare

`veloq import` accetta cartelle, file e archivi di file FIT, GPX e TCX. Chiede al telefono quali file ha già e invia solo gli altri. Il telefono li scansiona e mostra un'anteprima, che confermi tu, oppure `--yes` conferma al posto tuo. Il telefono deve essere aperto e sbloccato perché le uscite arrivino.

`veloq import --watch --yes DIR` resta in esecuzione e importa ogni file che compare o cambia, senza anteprima, quindi richiede `--yes`. Un file conta quando dimensione e orario sono rimasti uguali per `--settle` secondi (2 di default), e le cartelle vengono elencate di nuovo ogni `--rescan` secondi (10 di default) per i dischi che non inviano notifiche di cambiamento. Ogni file finisce come inviato, trattenuto, duplicato, illeggibile, rifiutato o in attesa.

## Esportare

`veloq export` scrive `fit`, `gpx`, `table` o `decrypted`, che corrispondono a File FIT, File GPX, Tabella delle attività e Archivio aperto della pagina Connect. Non ha una forma sigillata, che la pagina e Python invece hanno. `--since` e `--until` accettano un giorno come `YYYY-MM-DD`, letto come l'ora locale in cui l'uscita è stata registrata e non spostato dal fuso di questo computer, oppure secondi su quello stesso orologio, e `--sports` accetta famiglie di sport fra Ride, Winter, Run, Water, Foot, Strength e Other.

## Output e codici di uscita

L'avanzamento va sullo standard error e i risultati sullo standard output. Con `--json`, ogni riga è un evento: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` o `exported`. Un evento `waiting` dice perché: `background`, `dropped`, `silent` o `locked`. `locked` è una scrittura mentre il telefono non è in primo piano, e aprire Veloq la lascia proseguire.

| Uscita | Significa |
|---|---|
| 0 | Fatto, oppure niente da inviare |
| 1 | Un errore, come testo sullo standard error, o come evento `error` sullo standard output con `--json` |
| 2 | Un'importazione è stata rifiutata, o non ha salvato nulla |

Per il telefono, il collegamento del comando è elencato come `veloq-link-example`.
