---
title: Allenamenti di forza
description: Registrare una sessione di sollevamento serie per serie, riposare tra le serie, impostare bilancieri e dischi, e portare gli allenamenti dentro e fuori.
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
---

Una sessione di forza si registra serie per serie, non come un cronometro e una mappa. Veloq tiene il peso, le ripetizioni e il riposo di ogni serie, e la frequenza cardiaca se è abbinato un sensore.

## Partire

Apri **{{label recording.startActivity}}**, scegli Weight Training e avvialo. La schermata di avvio offre:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, quando il tuo calendario ha un allenamento di forza per oggi.
- **{{label strength.recorder.logPast}}**, un modulo per una sessione che non hai registrato dal vivo.
- **{{label strength.recorder.import}}**, per un file di allenamento.
- Un elenco dei tuoi allenamenti recenti, da rifare. Due sessioni con gli stessi esercizi contano come una voce sola.
- **{{label strength.recorder.savedWorkouts}}**, e **{{label strength.recorder.removedWorkouts}}**, che puoi ripristinare. Un allenamento salvato si può avviare e condividere dal telefono. Rinominarlo o cancellarlo si fa nel browser collegato, non sul telefono.

{{gallery strength-start history}}

## Durante l'allenamento

Ogni esercizio ha una riga per ogni serie: il peso, le ripetizioni e una spunta. Tocca una cifra per scriverla, tocca la spunta quando la serie è fatta. Una modifica a una serie passa alle serie sotto che avevano lo stesso valore. Il menu di una serie la segna come riscaldamento, lato sinistro o destro, oppure la fa per prossima. Il menu di un esercizio ne imposta il riposo, lo toglie o lo raggruppa con quello sopra o sotto.

Due esercizi raggruppati sono un **{{label strength.recorder.superset}}**, tre o più un **{{label strength.recorder.circuit}}**. Si alternano serie per serie, e il riposo aspetta la fine del giro.

Un esercizio che aggiungi porta con sé le serie dell'ultima sessione che lo aveva, segnate con quanto tempo fa, così parti da ciò che hai fatto. Un esercizio nuovo per te parte con una serie vuota.

{{gallery strength-live-workout mid-set}}

La barra in basso nomina la serie in corso. Durante un riposo fa il conto alla rovescia, con un pulsante per allungarlo o accorciarlo e uno per iniziare la serie successiva.

Quando chiudi una serie, il suo foglio mostra il conteggio che hai fatto e scandisce il conto alla rovescia nel pulsante di conferma a partire da {{fact recording.setConfirmSeconds}}. Se lo lasci stare, il conteggio viene confermato quando il conto arriva a zero. Un tocco sul foglio ferma il conto, e la serie aspetta che sia tu a confermarla.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** mostra una serie alla volta a caratteri grandi, con il conto alla rovescia del riposo e i muscoli lavorati. Il suo pulsante di chiusura nell'angolo in basso, o Indietro, ti riporta all'allenamento completo con la stessa serie in corso.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Su Android, un orologio Garmin che usa il campo dati di Veloq segue l'allenamento insieme a te. Riceve il piano quando l'allenamento parte e dopo ogni modifica che fai sul telefono, e la pressione del lap sull'orologio spunta la serie anche qui. Un piccolo simbolo di orologio nell'intestazione dice se l'orologio è connesso, ancora in attesa del piano o non risponde più. **{{label strength.watch.undo}}** annulla l'ultima pressione dall'orologio e riporta indietro anche l'orologio. Senza orologio, non cambia nulla. Una serie che l'orologio invia in ritardo conta comunque: finisce nell'allenamento anche dopo che l'hai fermato o concluso sul telefono, e un allenamento che scarti qui resta nascosto per {{fact recording.watchKeepDays}} giorni nel caso l'orologio abbia altro da dire.

Per continuare a sentire l'orologio con il telefono bloccato, Android vuole che Veloq abbia i dispositivi nelle vicinanze. Se rifiuti, l'orologio continua a seguire finché Veloq è sullo schermo.

Il riposo è spento finché non lo accendi. Scegli un valore predefinito sotto **{{label recording.settings}}**, o impostalo per un solo esercizio. Quando un riposo finisce ricevi una notifica con la serie successiva, su Android e iPhone, così puoi lasciare lo schermo. Su Android una notifica può arrivare in ritardo, perché Veloq non chiede allarmi esatti.

Se dimentichi di finire, dopo {{fact recording.forgottenHours}} ore senza niente spuntato Veloq ti chiede se concludere l'allenamento dall'ora in cui hai fatto qualcosa l'ultima volta. Ogni modifica viene salvata mentre la fai, quindi chiudere l'app non fa perdere nulla.

## Bilancieri e dischi

Sotto **{{label recording.settings}}**, la schermata **{{label strength.equipment.title}}** è dove elenchi i bilancieri, i dischi e i manubri e kettlebell a peso fisso che hai.

{{walk recording-equipment}}

Con tutto elencato, la vista focus mostra quali dischi vanno su ogni lato. Usa il minor numero di dischi, poi i più pesanti per primi. Un peso che non riesce a comporre viene segnalato con il più vicino sotto e sopra. A un'alzata con bilanciere viene offerto il bilanciere prima di una barra EZ. **{{label strength.equipment.share}}** e **{{label strength.equipment.import}}** spostano la configurazione tra telefoni.

## Registrare con un orologio

Un'alzata si può registrare su questo telefono e su un orologio nello stesso momento. La registrazione del telefono è la sessione che hai fatto qui, con le sue serie, ripetizioni e riposo. La registrazione dell'orologio è il file dell'orologio, con le letture che ha preso, e arriva a Veloq dalla fonte collegata da cui è passata.

Quando le due girano insieme per almeno metà della più breve, Veloq ne fa un solo allenamento, come descrive [quale cifra vince](../../sources/advanced/which-figure-wins/). Quando non succede, abbinale tu. Apri l'alzata su questo telefono, scegli **{{label strength.pairWithWatch}}** e seleziona la registrazione di quel giorno. Le serie del telefono sostituiscono quelle dell'orologio nell'unico allenamento, e il file del telefono viene tenuto accanto a quello dell'orologio.

**{{label strength.unpair}}**, nell'elenco **{{label activity.places.title}}** dell'alzata, restituisce entrambi com'erano: l'alzata del telefono viene salvata di nuovo dal suo file, e le serie dell'orologio tornano.

Un abbinamento fatto a mano resta tale nelle sincronizzazioni successive, e una separazione resta separata. Veloq non riabbina da solo una registrazione separata.

L'alzata del telefono viene inviata a intervals.icu come ogni registrazione. Se intervals.icu ha già la copia dell'orologio, per l'alzata del telefono non viene inviato altro. Altrimenti l'alzata viene inviata sotto l'allenamento abbinato.

## Concludere

Concludi mostra la durata, le serie, il volume totale e la frequenza cardiaca media, se c'è. Dai un nome alla sessione.

Le serie di riscaldamento restano fuori dal file salvato e dal riepilogo. Se lasci attivo **Strength summary** nelle impostazioni di registrazione, una riga per esercizio viene scritta nella descrizione dell'attività su intervals.icu, poi le tue note.

Le sessioni si caricano con le stesse regole di ogni registrazione. Vedi [la tua prima attività](../your-first-activity/). Per il resto, i numeri di dischi e limiti, vedi [riposo e dischi](../advanced/rest-and-plates/).
