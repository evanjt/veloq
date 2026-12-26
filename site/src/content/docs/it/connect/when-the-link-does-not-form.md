---
title: Quando il collegamento non si forma
description: Cosa significa ogni messaggio sulla pagina, e cosa fare.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

La maggior parte di ciò che va storto con Connect è una di tre cose: il telefono non è aperto, il codice è scaduto, oppure i due dispositivi non si trovano. I messaggi qui sotto sono le parole sulla pagina e sul telefono.

{{walk connect-read-errors}}

## La pagina e il telefono

| Vedi | Significa | Cosa fare |
|---|---|---|
| **Open Veloq on your phone and keep it unlocked** | Il telefono non risponde. | Apri Veloq e lascialo in primo piano. La pagina si connette da sola. |
| **Open Veloq on your phone to change this** | Le letture possono arrivare dalla copia o da un breve risveglio, ma una modifica richiede l'app in primo piano. | Apri Veloq sul telefono e rifallo. |
| **Needs your phone** | Quella pagina non è nella copia su questo computer. | Apri Veloq sul telefono. |
| **Not a valid link code, or it has expired**, sul telefono | Il codice ha più di {{fact link.pairingSeconds}} secondi, oppure è già stato usato. | Prendi un codice nuovo dalla pagina e inquadralo di nuovo. |
| **Update Veloq on your phone** | Il telefono è più vecchio di ciò che la pagina parla. | Aggiorna Veloq, poi ricarica la pagina. |
| **Reload this page** | Il telefono è più nuovo della pagina. | Ricarica. Se resta, la pagina più nuova non è ancora online. |
| **This browser cannot link to the phone** | Il browser non riesce a stabilire la connessione o a conservare la sua chiave. | Usa una versione aggiornata di Chrome, Edge o Firefox. |
| **This browser forgot its link** | I suoi dati salvati sono stati cancellati. | Inquadra di nuovo. |

{{walk connect-phone-behind}}

## Collegato, ma la pagina aspetta

Per la maggior parte delle cose il collegamento ha bisogno del telefono aperto. Leggere dalla copia funziona anche senza, e una notifica push può svegliare il telefono per qualche secondo per portare ciò che è cambiato. Scritture, importazioni ed esportazioni richiedono sempre Veloq aperto e in primo piano.

Su un iPhone un risveglio che non viene consegnato mostra invece una notifica da toccare.

Dopo che ti scolleghi dal telefono, o quando il telefono è rimasto fuori portata per un po', la pagina offre **Notify phone**. Chiede all'helper di mostrare una notifica sul telefono, che tocchi per aprire Veloq. La pagina dice quando la richiesta è stata inviata. L'helper consente una sola notifica di questo tipo al giorno per ogni collegamento, quindi una seconda pressione lo stesso giorno viene rifiutata e la pagina lo dice.

## I due dispositivi non si trovano

Veloq non usa nessun server per trasportare i tuoi dati. I dispositivi si incontrano tramite un helper che li presenta, poi parlano direttamente. Se non si forma un percorso diretto, il collegamento non funziona, e non c'è un relay di riserva.

- Metti prima entrambi sulla stessa rete Wi-Fi. Il consiglio della pagina stessa, quando non raggiunge il telefono, è lo stesso.
- Sotto **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, controlla che **{{label remoteLink.directTitle}}** sia attivo. Lo è per impostazione predefinita. Lì il telefono mostra ogni indirizzo su cui risponde, ciascuno con il proprio **{{label remoteLink.directAddressCopy}}**.
- Con una VPN il telefono ha più di un indirizzo, e il computer ne raggiunge solo alcuni. Quando la pagina dice che il telefono non ha risposto, offre una casella per un indirizzo: scrivine uno che il telefono mostra e la pagina lo chiama subito. Il comando `veloq` accetta lo stesso indirizzo con `--phone ADDR:PORT`.
- Una rete di lavoro o per ospiti che isola i dispositivi tra loro blocca un percorso diretto.
- Raggiungere un computer di casa da un telefono con i dati mobili non è stato misurato, quindi Veloq non lo promette.

## Un collegamento che non c'è più

Un collegamento scade dopo {{fact link.idleDays}} giorni senza connessione. La pagina ha allora bisogno di una nuova scansione. Puoi anche rimuovere un browser dal telefono sotto **{{label remoteLink.title}}**, e la pagina chiederà di essere collegata di nuovo.

[Collegare un computer](../linking-a-computer/) ha i passi.
