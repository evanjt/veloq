---
title: Registrazione
description: Come Veloq registra un'attività sul telefono, cosa fa quando qualcosa va storto e cosa manda fuori dall'app.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq registra le attività sul telefono stesso: una traccia GPS all'aperto, i sensori al chiuso, un registro serie per serie in un allenamento di forza. Non serve nessun account nostro, e una registrazione va solo dove la mandi tu.

## Parti da qui

- [La tua prima attività](your-first-activity/): avviare, muoversi, fermare, salvare.
- [Sensori](sensors/): abbinare una fascia, un misuratore di potenza o un sensore di cadenza.
- [Allenamenti pianificati e percorsi](planned-workouts/): partire dal calendario e seguire un percorso salvato.
- [Allenamenti di forza](strength-workouts/): serie, recupero, bilancieri e dischi.
- [L'orologio Garmin](garmin-watch/): la schermata di Veloq su un orologio, il piano che tiene e seguire un allenamento.
- [Widget e scorciatoie](widgets-and-shortcuts/): widget nella schermata Home e modi per entrare con un tocco.
- [Notifiche](notifications/): cosa pubblica Veloq e cosa gli serve per farlo.

## Il dettaglio

Per quando vuoi il funzionamento che sta dietro.

- [GPS e pausa automatica](advanced/gps-and-auto-pause/)
- [Riprendere una registrazione](advanced/resuming-a-recording/)
- [Recupero e dischi](advanced/rest-and-plates/)
- [Notifiche e cosa inviano](advanced/notification-payloads/)
- [Limiti](advanced/limits/)
