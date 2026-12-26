---
title: Cosa invia il collegamento
description: Cosa passa tra il telefono e un computer, cosa può vedere ogni aiutante lungo la strada, e cosa può fare un dispositivo collegato.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect non ha nessun server che tenga la tua libreria. La pagina, il comando `veloq` e il pacchetto Python parlano ciascuno con il tuo telefono su un unico canale cifrato tra i due dispositivi. Questa pagina elenca cos'altro c'è di mezzo e cosa può vedere ciascuno.

{{diagram linking-a-computer}}

## Creare il collegamento

Il computer mostra un invito, un codice QR che dura {{fact link.pairingSeconds}} secondi. Il tuo telefono lo scansiona e ti chiede cosa può fare il dispositivo prima che venga condiviso qualcosa.

Poi i due lati dimostrano di avere il segreto dell'invito. Ogni prova è un HMAC-SHA256 con quel segreto sul ruolo di chi la manda e sulle impronte di entrambi i certificati, quindi una prova fatta per un lato non passa mai per quella dell'altro. Ogni estremo poi tiene l'impronta dell'altro e rifiuta un certificato che non corrisponde, così uno sconosciuto sul relay non può prendere il posto di nessuno dei due. Un codice digitato è più debole di un codice QR, il cui segreto è fatto di 32 byte casuali che il relay non vede mai: il codice ha 60 bit, e al relay viene detta la stanza che nomina, quindi ogni tentativo viene reso costoso allungando il codice con Argon2id prima di ricavarne stanza e segreto. Un relay che scopre un codice può comunque prendere il posto di uno dei due estremi per quell'abbinamento.

Il segreto si consuma al primo uso, buona o cattiva che sia la prova. Un collegamento poi dura {{fact link.idleDays}} giorni dopo l'ultima connessione, e ogni connessione lo rinnova.

## Chi vede cosa

| Aiutante | Cosa vede | Cosa non vede mai |
|---|---|---|
| La stanza del relay, a `{{fact hosts.relay}}` | L'offerta, la risposta, i candidati di connessione e un saluto, e gli indirizzi di entrambi gli estremi finché la stanza è aperta | Qualsiasi dato della libreria. Il canale è cifrato tra i due dispositivi |
| Il record di risveglio | La chiave di risveglio, il token push del telefono, la sua piattaforma, una scadenza e gli orari dei risvegli recenti | Nomi, attività, chi sei |
| Il servizio push | Che un risveglio è stato inviato, e su un iPhone il testo fisso "A linked browser is asking to connect" | Il nome di un dispositivo o qualsiasi dato |
| Il server STUN, `{{fact hosts.stun}}` | Una ricerca di indirizzo | Nient'altro |
| `veloq.fit` | Che una pagina statica è stata scaricata. Fornisce anche il codice della pagina a ogni visita | Niente di ciò che passa sul collegamento, a meno che l'host non venga preso: scrive il codice che legge la libreria |

La pagina a `veloq.fit/connect` viene costruita da una release e controllata ogni giorno. Ogni pubblicazione scrive un elenco firmato dell'SHA-256 di ogni file, e un lavoro giornaliero rilegge la pagina pubblicata e fallisce a qualsiasi differenza. Questo scopre una pagina cambiata. Non la ferma, e non vede una pagina servita a un solo browser. Per non fidarti affatto dell'host, usa `veloq connect`, che serve la pagina dal tuo computer.

La stanza ha due peer, e un terzo che entra spinge fuori il più vecchio. Accetta quattro tipi di messaggio, limita la dimensione di un messaggio e il numero che ogni peer può mandare, e si chiude dopo dieci minuti, quindi non può servire da canale per nient'altro.

La content security policy della pagina le permette di raggiungere se stessa, il server di supporto e gli host delle tessere di mappa e di quota, e nient'altro.

Un telefono e un computer sulla stessa rete possono connettersi senza passare dal relay, e la connessione allora dice **{{label connectPage.connection.pathDirect}}**. Attraverso internet dice **{{label connectPage.connection.pathInternet}}**. Una connessione che il relay ha presentato dice di essere stata impostata da **{{label connectPage.connection.setUpRelay}}**, qualunque sia il percorso che poi segue. Il relay fa passare solo l'avvio: **{{label remoteLink.howRelay}}** Non c'è nessun relay dei dati, quindi se i due dispositivi non riescono a formare un percorso diretto, il collegamento non funziona.

## Svegliare il telefono

Un browser collegato tiene una sua copia e può chiedere al telefono di inviare ciò che è cambiato anche quando Veloq non è aperta. Questo è un push, e il worker tiene la chiave di risveglio e il token push del telefono finché dura il collegamento. Limita un collegamento a due risvegli silenziosi al minuto e sei all'ora, e a un risveglio visibile, una notifica che tocchi, al giorno. Un push aspetta il telefono al massimo un minuto.

Il telefono risponde per qualche secondo, e solo in lettura. Le scritture richiedono Veloq davanti a te, perché una modifica sul collegamento dovrebbe essere una che puoi vedere. Una scrittura a telefono bloccato viene rifiutata, e la pagina dice di aprire Veloq sul telefono. Mentre un computer è collegato, lo schermo del telefono resta acceso.

## Cosa può fare un dispositivo collegato

Ogni collegamento ha quattro permessi, impostati sul telefono quando lo crei e cambiati dopo sotto **{{label remoteLink.title}}**. La lettura è sempre concessa. Modifica, importazione ed eliminazione sono interruttori, e l'eliminazione parte spenta.

| Permesso | Gli lascia |
|---|---|
| Read | Leggere la libreria ed esportarla, e chiudere il proprio collegamento |
| Edit | Rinominare, escludere e cambiare impostazioni e sezioni |
| Import | Portare dentro file di attività |
| Delete | Rimuovere sezioni, etichette e allenamenti di forza |

Nessun metodo elimina un'attività, qualunque siano i permessi. L'insieme dei metodi è quello dei {{fact link.methodCount}} che [il riferimento API del collegamento](/api/) elenca, al protocollo {{fact link.protocol}}.

Una connessione tiene sedici richieste alla volta e risponde **busy** a quelle in più, e ogni elenco si legge una pagina per volta.

Il paese accanto a ogni connessione sul telefono viene cercato in una tabella dentro l'app, quindi nessun servizio esterno viene interpellato, ed è approssimativo: registra dove un blocco di indirizzi è stato assegnato per la prima volta.
