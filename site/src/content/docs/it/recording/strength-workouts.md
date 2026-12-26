---
title: Allenamenti di forza
description: Registrare una sessione di sollevamento serie per serie, riposare tra le serie, impostare bilancieri e dischi, e portare gli allenamenti dentro e fuori.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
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
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Una sessione di forza si registra serie per serie, non come un cronometro e una mappa. Veloq tiene il peso, le ripetizioni e il riposo di ogni serie, e la frequenza cardiaca se è abbinato un sensore.

## Partire

Apri **{{label recording.startActivity}}**, scegli Weight Training e avvialo. La schermata di avvio offre:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, che salva un allenamento senza avviarlo. Vedi sotto.
- **{{label recording.startWithPlan}}**, quando il tuo calendario ha un allenamento di forza per oggi.
- **{{label strength.recorder.logPast}}**, un modulo per una sessione che non hai registrato dal vivo.
- **{{label strength.recorder.import}}**, per un file di allenamento.
- Un elenco dei tuoi allenamenti recenti, da rifare. Due sessioni con gli stessi esercizi contano come una voce sola.
- **{{label strength.recorder.savedWorkouts}}**, e **{{label strength.recorder.removedWorkouts}}**, che puoi ripristinare. Un allenamento salvato si può avviare e condividere dal telefono. Rinominarlo o cancellarlo si fa nel browser collegato, non sul telefono.

{{gallery strength-start history}}

## Costruire un allenamento

**{{label strength.build.title}}** elenca i tuoi esercizi in ordine. Ogni esercizio ha le sue serie, e un tocco su una serie apre ripetizioni o tempo, peso e riscaldamento su un tastierino. **{{label strength.recorder.addExercise}}** apre la scelta dell'esercizio. Due pulsanti spostano un esercizio su o giù, e **{{label strength.recorder.groupWithNext}}** ne fa un gruppo con il successivo. Il riposo dopo un esercizio, o dopo il suo gruppo, ha un proprio selettore. Non serve trascinare nulla.

Ogni serie che costruisci è una serie pianificata. Nulla è fatto finché non lo fai. Un allenamento salvato ha bisogno di un nome e compare sotto **{{label strength.recorder.savedWorkouts}}**.

La stessa pagina si apre da una voce del piano in un giorno di Weight Training: **{{label weekPlan.buildWorkout}}** costruisce la copia propria della voce, e **{{label strength.build.saveForReuse}}** la tiene anche come allenamento salvato. Cambiare in seguito un allenamento salvato non cambia mai una voce costruita da esso. L'ora della voce resta vuota a meno che tu non la scriva, perché Veloq non la ricava dalle serie.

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

Su Android, un orologio Garmin che usa il campo dati di Veloq segue l'allenamento insieme a te. Riceve il piano quando l'allenamento parte e dopo ogni modifica che fai sul telefono, e la pressione del lap sull'orologio spunta la serie anche qui. Un piccolo simbolo di orologio nell'intestazione dice se l'orologio è connesso, ancora in attesa del piano o non risponde più. **{{label strength.watch.undo}}** annulla l'ultima pressione dall'orologio e riporta indietro anche l'orologio. Senza orologio, non cambia nulla. Una serie che l'orologio invia in ritardo conta comunque: finisce nell'allenamento anche dopo che l'hai fermato o concluso sul telefono, e un allenamento che scarti qui resta nascosto per {{fact recording.watchKeepDays}} giorni nel caso l'orologio abbia altro da dire. Ogni pressione trova la serie per cui è stata fatta, anche se nel frattempo hai aggiunto o tolto serie qui. Cambia ripetizioni o peso della stessa serie su entrambi e vince la modifica più recente.

L'intestazione contiene il cronometro e le serie fatte. Con una frequenza cardiaca in arrivo, mostra anche l'ultima lettura accanto a una traccia degli ultimi minuti.

{{gallery strength-live-header heart-rate}}

Tocca il simbolo dell'orologio per aprire **{{label strength.watch.sheet.title}}**. Nomina l'orologio, dice da quanto Veloq non lo sente e se il piano è sull'orologio o ancora in arrivo. Quando qualcosa non va, un pulsante offre la soluzione, come inviare di nuovo il piano. Una riga in fondo apre la pagina dell'orologio Garmin.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Metti in pausa l'alzata sull'orologio e il telefono segue. La schermata lascia il posto a **{{label strength.recorder.pausedOnWatch}}**, con a che punto dell'alzata si è fermata e le tue serie com'erano. **{{label strength.recorder.resumePaused}}** restituisce l'alzata al telefono. **{{label strength.recorder.finishPaused}}** passa al riepilogo, che chiude l'alzata alla pausa. Se poi l'orologio tace, Veloq offre di concludere l'alzata all'ora in cui si è fermata.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Hai pianificato una sessione di forza per oggi, o per un giorno qualsiasi di questa settimana? Senza nessuna alzata in corso, guida l'elenco di avvio dell'orologio, subito dopo l'alzata vuota, segnata Today o Any day. Avviala da lì e l'alzata parte dalle serie proprie della voce, poi risponde alla voce quando la concludi. Scarta l'alzata e la voce resta aperta. Una voce fatta solo di parole non ha serie, quindi non è elencata. Una a cui hai risposto o che hai eliminato dopo l'invio dell'elenco non avvia nulla, e l'orologio riceve di nuovo l'elenco.

Hai avviato il prossimo allenamento sull'orologio mentre l'ultimo stava sul riepilogo? Nessun danno. Veloq salva l'allenamento fermato con il suo nome abituale, con ogni serie che hai spuntato, e il nuovo prosegue. Un allenamento fermato senza nessuna serie spuntata viene messo da parte invece di essere salvato.

Tutto ciò che riguarda il collegamento sta in un'unica pagina: **{{label remoteLink.title}}**, poi **{{label garminWatch.title}}** sotto **{{label remoteLink.groupWatches}}**. La scheda in cima nomina l'orologio, dice a che punto è il collegamento (connesso, piano in arrivo, piano sull'orologio, fuori portata) e offre il passo successivo quando serve, come **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** elenca ciò che l'orologio contiene e ciò che è stato inviato ma non ancora confermato. **{{label garminWatch.syncNow}}** invia le sezioni che mancano all'orologio e gli chiede cosa contiene. **{{label garminWatch.helpTitle}}** ripiega i passi di configurazione, lo stato di installazione della schermata dell'alzata, un pulsante di prova e l'attività recente del collegamento.

La schermata Veloq si aggiunge sull'orologio, una volta per ogni sport. I passi sono in [L'orologio Garmin](../garmin-watch/).

Per continuare a sentire l'orologio con il telefono bloccato, Android vuole che Veloq abbia i dispositivi nelle vicinanze. Se rifiuti, l'orologio continua a seguire finché Veloq è sullo schermo.

Il riposo è spento finché non lo accendi. Scegli un valore predefinito sotto **{{label recording.settings}}**, o impostalo per un solo esercizio. Quando un riposo finisce ricevi una notifica con la serie successiva, su Android e iPhone, così puoi lasciare lo schermo. Su Android una notifica può arrivare in ritardo, perché Veloq non chiede allarmi esatti.

Hai dimenticato di salvare? Veloq ci pensa. Un allenamento che hai fermato si salva da solo {{fact recording.forgottenHours}} ore dopo, o appena arriva la copia dell'orologio. Uno lasciato in corso senza niente spuntato per {{fact recording.forgottenHours}} ore viene fermato all'ultima cosa che hai fatto e si salva da solo {{fact recording.assumedSaveHours}} ore dopo. Nulla si salva da solo mentre il suo riepilogo è sullo schermo, un nome che hai scritto lì è quello che prende, la voce del piano che hai scelto lì è quella a cui risponde, e con l'app chiusa tutto avviene la prossima volta che la apri. Ogni modifica viene salvata mentre la fai, quindi chiudere l'app non fa perdere nulla.

## Bilancieri e dischi

Sotto **{{label recording.settings}}**, la schermata **{{label strength.equipment.title}}** è dove elenchi i bilancieri, i dischi e i manubri e kettlebell a peso fisso che hai.

{{walk recording-equipment}}

Con tutto elencato, la vista focus mostra quali dischi vanno su ogni lato. Usa il minor numero di dischi, poi i più pesanti per primi. Un peso che non riesce a comporre viene segnalato con il più vicino sotto e sopra. A un'alzata con bilanciere viene offerto il bilanciere prima di una barra EZ. **{{label strength.equipment.share}}** e **{{label strength.equipment.import}}** spostano la configurazione tra telefoni.

## Registrare con un orologio

Un'alzata si può registrare su questo telefono e su un orologio nello stesso momento. La registrazione del telefono è la sessione che hai fatto qui, con le sue serie, ripetizioni e riposo. La registrazione dell'orologio è il file dell'orologio, con le letture che ha preso, e arriva a Veloq dalla fonte collegata da cui è passata.

Quando le due girano insieme per almeno metà della più breve, Veloq ne fa un solo allenamento, come descrive [quale cifra vince](../../sources/advanced/which-figure-wins/). Quando non succede, abbinale tu. Apri l'alzata su questo telefono, scegli **{{label strength.pairWithWatch}}** e seleziona la registrazione di quel giorno. Le serie del telefono sostituiscono quelle dell'orologio nell'unico allenamento, e il file del telefono viene tenuto accanto a quello dell'orologio.

**{{label strength.unpair}}**, nell'elenco **{{label activity.places.title}}** dell'alzata, restituisce entrambi com'erano: l'alzata del telefono viene salvata di nuovo dal suo file, e le serie dell'orologio tornano.

Un abbinamento fatto a mano resta tale nelle sincronizzazioni successive, e una separazione resta separata. Veloq non riabbina da solo una registrazione separata.

Un'alzata seguita dal tuo orologio aspetta che la copia dell'orologio arrivi tramite intervals.icu prima che il file del telefono venga inviato. Se la copia arriva, per l'alzata del telefono non viene inviato altro. Se passa un giorno senza, Veloq controlla una volta quel giorno su intervals.icu. Un'alzata della stessa sessione già presente viene tenuta e non si invia nulla. Altrimenti l'alzata del telefono viene inviata sotto l'allenamento abbinato, e così ogni successiva finché non arriva una nuova copia dell'orologio. Mentre aspetta, l'elenco **{{label activity.places.title}}** dell'alzata dice «In attesa della copia del tuo orologio». **Carica ora** salta l'attesa. Un'alzata che nessun orologio ha seguito viene inviata subito.

Un orologio può contenere una serie che il tuo telefono non ha mai sentito, come una fatta dopo l'ultima pressione. Quando il suo file ha serie finite dopo tutte quelle che il telefono ha, la pagina dell'alzata chiede una sola volta: **{{label strength.watchQuestion.keep}}** o **{{label strength.watchQuestion.add}}**. Aggiungere inserisce ogni serie con la sua ora e le ripetizioni vuote, da riempire. La tua risposta viene conservata per quel file, quindi Veloq non chiede di nuovo, nemmeno dopo uno scollegamento e un nuovo abbinamento.

## Concludere

Concludi mostra la durata, le serie, il volume totale e la frequenza cardiaca media, se c'è. Dai un nome alla sessione.

Non sei pronto a tornare all'allenamento fermato? **{{label strength.recorder.startAnother}}** sul riepilogo ti porta alla schermata di avvio, e partire da lì salva prima quello fermato. Una volta che un altro allenamento è in corso, tornare al vecchio è rifiutato, con una riga che dice perché.

Un allenamento finito senza nessuna serie spuntata non viene salvato. Per un giorno aspetta nella schermata di avvio come una riga con l'ora in cui è iniziato, dove **{{label strength.recorder.untickedLog}}** apre il modulo con la durata già inserita e **{{label strength.recorder.untickedDiscard}}** lo rimuove. Poi sparisce. Uno con una frequenza cardiaca o un riscaldamento spuntato resta tra le tue registrazioni e non viene mai rimosso senza che tu lo chieda.

Le serie di riscaldamento restano fuori dal file salvato e dal riepilogo. Se lasci attivo **Strength summary** nelle impostazioni di registrazione, una riga per esercizio viene scritta nella descrizione dell'attività su intervals.icu, poi le tue note.

Le sessioni si caricano con le stesse regole di ogni registrazione. Vedi [la tua prima attività](../your-first-activity/). Per il resto, i numeri di dischi e limiti, vedi [riposo e dischi](../advanced/rest-and-plates/).
