---
title: Avviare un relay tuo
description: Come presentare telefono e computer tramite un relay che gestisci tu, cosa cambia e cosa resta a quello di Veloq.
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Il relay di Veloq a `{{fact hosts.relay}}` è un aiutante che presenta il tuo telefono e un computer l'uno all'altro. Vede i messaggi di configurazione e gli indirizzi di entrambi i lati mentre si incontrano, poi si fa da parte, e la tua libreria non ci passa mai. Se preferisci non usarlo nemmeno per questo, puoi avviarne uno tuo.

## Cosa fa un relay

Fa passare i messaggi di configurazione tra due dispositivi, e nient'altro. Un relay non trasporta i dati della libreria. Se i due dispositivi, una volta presentati, non trovano un percorso diretto, il collegamento fallisce.

## Avviarne uno

Su un computer che entrambi i dispositivi possono raggiungere, esegui:

```
veloq relay
```

Stampa l'indirizzo da dare al telefono, che finisce con una barra. `--listen` sceglie indirizzo e porta su cui ascoltare, e senza il relay prende ogni indirizzo di rete del computer sulla porta 8787.

Per raggiungere il relay via TLS senza un secondo programma, dagli una catena di certificati e la sua chiave, entrambi file PEM:

```
veloq relay --cert chain.pem --key key.pem
```

Allora serve `wss` sulla stessa porta, e dà al telefono un indirizzo `wss://` da inserire con un nome per cui il certificato è valido. Darne uno dei due senza l'altro viene rifiutato. Il relay non rinnova né scarica certificati, quindi riavvialo dopo aver sostituito i file.

Sul telefono, apri **{{label remoteLink.title}}**, poi **{{label remoteLink.advancedTitle}}**, e inserisci l'indirizzo in **{{label remoteLink.relayLabel}}**. Il telefono lo controlla e dice **{{label remoteLink.relayAnswered}}** o **{{label remoteLink.relayNoAnswer}}** Un campo vuoto torna al relay di Veloq. **{{label remoteLink.stunLabel}}** funziona allo stesso modo per il server STUN, come `host:port`.

{{walk settings-linked-devices}}

Un invito porta con sé la scelta del relay fatta dal telefono, così i due lati si incontrano nello stesso posto. Un computer che indica un relay per conto suo, con `veloq pair --relay`, lo dice al telefono allo stesso modo.

## Servire la pagina da te

La pagina Connect è un insieme di file statici, e puoi servirli anche da te.

`veloq connect` serve la pagina dal tuo computer e la apre in un browser. La pagina è quella con cui il comando è stato compilato. La porta resta {{fact connect.port}} a meno che tu non ne dia un'altra, perché un browser conserva il suo abbinamento per ogni indirizzo e una porta cambiata ripartirebbe ogni volta senza abbinamento. Una pagina servita dal tuo indirizzo è un collegamento a sé, separato da quello fatto su `veloq.fit/connect`. Se non vuoi caricare una pagina web da un host a ogni visita, questa copia è la scelta giusta: cambia solo quando installi una nuova versione del comando.

Ogni release allega anche la pagina come zip, così puoi ospitarla su un server tuo. Il workflow di release attesta ogni file che allega, quindi `gh attestation verify <file> --repo <owner>/<repo>` controlla un download rispetto a esso. Una copia compilata con `cargo install` dal registro dei crate non è attestata.

## Cosa resta al server di supporto di Veloq

Due cose non passano al tuo relay.

- **I risvegli.** Un relay tuo presenta i dispositivi, e non ha nessun percorso per un risveglio. Il telefono registra il suo risveglio solo con il server di supporto di Veloq, che risponde alle richieste di risveglio solo per le origini che elenca. Il server di supporto di Veloq risponde ai risvegli per la propria pagina e per `veloq connect` sulla sua porta predefinita, a `127.0.0.1` o `localhost`. Una pagina su qualsiasi altra origine, compresa quella copia su una porta che hai scelto, non può svegliare un Veloq chiuso, e legge solo mentre l'app è aperta sul telefono. [Cosa invia il collegamento](../what-the-link-sends/) spiega come funzionano i risvegli.
- **Una pagina su https.** Una pagina caricata su un indirizzo sicuro può aprire solo socket sicuri, quindi a una pagina così dai un relay a un indirizzo `wss`, avviando `veloq relay` con `--cert` e `--key`, oppure con un proxy TLS davanti.

Un relay che gestisci è privato quanto la macchina su cui gira, e può leggere i messaggi di configurazione, che nominano gli indirizzi di entrambi i lati. Non può leggere la libreria, perché il canale è cifrato tra i due dispositivi.
