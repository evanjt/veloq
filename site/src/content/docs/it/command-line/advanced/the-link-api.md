---
title: L'API del collegamento
description: Come si chiamano e si autorizzano i metodi del telefono, le versioni del protocollo, i limiti di una connessione, gli errori che una chiamata può restituire e cosa il collegamento non offre.
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Tutto ciò che fanno la pagina Connect, il comando `veloq` e il pacchetto Python è una chiamata a un metodo con nome sul telefono. Questa pagina è ciò che serve sapere a chi scrive script su quelle chiamate. Non è un'interfaccia web: il telefono non offre nessun indirizzo a cui mandare una richiesta.

## Nessun indirizzo web

Non c'è nessuna interfaccia HTTP o REST, e nessun server sul tuo computer che tenga i tuoi dati. Uno script raggiunge il telefono tramite il [comando `veloq`](../the-veloq-command/), il [pacchetto Python](../scripts-in-python-and-a-shell/) o il client Rust, e ciascuno tiene il collegamento cifrato descritto in [cosa invia il collegamento](../../../connect/advanced/what-the-link-sends/).

## Metodi

Un metodo ha un nome come `feed.page`, il permesso che richiede, se scrive e una descrizione. `veloq methods` elenca ogni metodo di un telefono con il suo permesso, e `veloq get METHOD '{"limit":5}'` e `veloq call` ne eseguono uno con i parametri in JSON.

La tabella appartiene al motore. L'elenco dei metodi, i tipi TypeScript e lo schema JSON sono generati da lì, quindi un metodo aggiunto nel motore compare in tutti e tre.

Ogni chiamata richiede uno di quattro permessi, che l'atleta concede all'abbinamento:

| Permesso | Permette a un dispositivo di |
|---|---|
| read | Fare ogni lettura ed esportare la libreria. Un dispositivo lo ha sempre |
| edit | Rinominare, escludere, cambiare le impostazioni e modificare le sezioni |
| import | Portare dentro file di attività |
| delete | Rimuovere una sezione, un allenamento di forza o un'etichetta da ogni uscita |

Nessun metodo elimina un'uscita.

## Versioni del protocollo

Il telefono e un client indicano ciascuno le versioni più recente e più vecchia che parlano in `link.hello`, che viene inviato per primo, e comunicano con la più alta che hanno in comune. La versione attuale è {{fact link.protocol}}, e la più vecchia a cui il telefono risponde ancora è {{fact link.oldestProtocol}}. A un client più vecchio della versione più vecchia del telefono, o a un telefono più vecchio di quella del client, viene detto di aggiornare.

Dalla versione 3 una risposta è un insieme di frame binari: ciascuno porta fino a 16 KiB dietro un'intestazione di 10 byte, e una risposta lunga viene compressa con gzip prima di essere tagliata.

## Limiti

- Una connessione tiene {{fact link.asksOutstanding}} richieste in sospeso. Alla successiva si risponde con `busy` e non viene eseguita.
- Un elenco risponde con al massimo {{fact link.pageRows}} righe a pagina. Chiedi la pagina successiva per proseguire.
- Un'esportazione si legge al massimo 1 MiB alla volta.

## Errori

| La risposta | Significa |
|---|---|
| `not linked` | Il telefono non ha nessun collegamento per questo dispositivo, oppure il collegamento è finito |
| `not permitted: this device has no X scope` | La chiamata richiede un permesso che il dispositivo non ha ricevuto |
| `phone locked` | Una scrittura, mentre Veloq non è in primo piano sul telefono |
| `unknown method: NAME` | Il telefono non ha nessun metodo con quel nome |
| `busy` | C'erano già {{fact link.asksOutstanding}} richieste in sospeso |
| `bad id` | L'id della richiesta è uno che un frame non può portare |
| `version` | I due lati non condividono nessuna versione del protocollo |
