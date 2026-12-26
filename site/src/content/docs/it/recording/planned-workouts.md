---
title: Allenamenti pianificati e percorsi
description: Avviare un allenamento dal tuo calendario intervals.icu, come girano i passi e seguire un percorso salvato mentre registri.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Se pianifichi l'allenamento in intervals.icu, Veloq può avviare il piano per te. Una libreria senza calendario (solo file, Garmin o un archivio salute) non ha allenamenti pianificati da offrire, ma il tuo piano funziona comunque. Come scriverlo è su [pianificare l'allenamento](../../fitness/planning/).

## Partire da un piano

Apri **{{label recording.startActivity}}**. Gli allenamenti pianificati di oggi sono elencati lì. Tocca **{{label recording.startWithPlan}}** accanto a uno e il piano viene collegato. La registrazione parte nello sport dell'allenamento, a meno che su quella schermata tu non abbia scelto uno sport diverso della stessa famiglia, ciclismo o corsa. Quindi **{{label activityTypes.VirtualRide}}** su un giro pianificato mantiene il piano al coperto e **{{label activityTypes.Treadmill}}** su una corsa pianificata fa lo stesso. Qualsiasi altra scelta, o nessuna, lascia stare lo sport dell'allenamento, e uno sport che è solo quello predefinito non cambia mai un piano.

{{walk feed-record}}

Veloq copia il piano quando parti. Se a metà cambi l'allenamento in intervals.icu, la registrazione tiene la copia con cui è iniziata. L'attività finita viene abbinata all'evento del calendario quando viene caricata.

## Partire da una riga del tuo piano settimanale

Una nuova riga di corsa, bici o nuoto può prendere i passi da **{{label weekPlan.buildSteps}}** prima di essere salvata. Se cambi i passi di un allenamento salvato, Veloq elenca le voci in arrivo che ne tengono una copia, ognuna con un interruttore. Attiva quelle che devono ricevere la modifica e premi applica. Un solo Annulla le rimette com'erano. Le copie che hai modificato nel frattempo e i giorni già passati non sono elencati.

Le sessioni e le gare del tuo piano settimanale per oggi, e quelle senza giorno, sono elencate sotto gli allenamenti del calendario con lo stesso **{{label recording.startWithPlan}}**. Una nota, un tempo libero o un obiettivo è qualcosa da leggere, non da avviare, quindi non lo è mai. Una riga che contiene un allenamento di forza parte da una propria copia di esso, presa quando metti l'allenamento sulla riga, quindi cambiare o eliminare in seguito l'allenamento salvato non tocca mai una riga già pianificata. Una sessione copiata parte dalle sue serie e qualsiasi altra riga avvia una semplice registrazione del suo sport, o dello sport che hai scelto della stessa famiglia, come sopra. Quando salvi, l'attività viene unita alla riga, e una riga da cui hai già registrato non viene offerta di nuovo. Scartare la registrazione lascia la riga com'era. La riga resta in Veloq a meno che tu non accenda **{{label planExchange.switch}}** nella pagina **{{label planReminder.pageTitle}}**. Con l'interruttore acceso, la riga viene inviata con il suo giorno, sport, parole, ora, distanza, passi e nota, e può andare anche l'abbinamento. Con l'interruttore spento, col caricamento va solo il numero di un allenamento del calendario, come prima. Vedi [scambiare i piani](../../sources/exchanging-plans/).

## Scegliere la voce a cui risponde una registrazione

Il riepilogo di una registrazione ha una riga **{{label recording.plan.row}}** quando la registrazione viene da una voce, o questa settimana ne ha una aperta. Mostra la voce, oppure **{{label recording.plan.choose}}**. Toccala per scegliere un'altra voce aperta della settimana, tua o del calendario, oppure **{{label recording.plan.none}}**. Non chiede mai e non blocca mai Save. La scelta viene conservata subito in Veloq, senza rete, quindi la voce risulta fatta all'istante. Il numero dell'allenamento del calendario va a intervals.icu col caricamento solo quando la voce a cui si risponde è l'allenamento da cui sei partito. Qualsiasi altra scelta, o nessuna, non invia nessun numero. Nessuna dopo essere partito da una voce lascia l'attività in nessun piano, quindi l'abbinamento del calendario non la riporta.

### I passi in una riga

Quando le parole di una riga si leggono come passi per il suo sport, come `4x8min hard, 2min easy`, il pannello elenca i passi con i loro tempi e le loro distanze sotto il testo, accanto a **Follow these steps**. L'interruttore è spento per una riga nuova. Se è acceso, una registrazione avviata dalla riga fa girare quei passi come quelli di un allenamento del calendario. Una riga le cui parole non si leggono come passi, un allenamento di forza salvato e uno sport senza lettura restano testo e non mostrano né l'elenco né l'interruttore. Cambiare le parole in modo che si leggano diversamente rimette l'interruttore su spento.

Un obiettivo nelle parole diventa l'obiettivo del passo. Così `4x8min @ 95-100%, 2min easy` in un allenamento di ciclismo segue quattro passi da 8 minuti al 95-100 % dell'FTP, e la registrazione mostra la barra dei passi. Veloq legge `% FTP`, i watt, una zona di potenza, `% LTHR`, `% FC max`, i bpm, una zona di frequenza cardiaca e un passo come `4:30/km`. Una percentuale o una zona senza misura indicata è potenza, e solo in un allenamento di ciclismo. Una percentuale è convertita in watt o bpm dalla soglia salvata per lo sport. Senza soglia salvata, la percentuale resta da sola. Le parole che nominano due obiettivi, o uno che Veloq non sa collocare, restano parole. <!-- figure: an example of a line's words, not a stored figure -->

## Come girano i passi

- Un passo a tempo scorre alla rovescia sul cronometro del movimento, quindi una pausa non lo consuma.
- Un passo a distanza finisce quando l'hai percorsa.
- Un passo senza nessuno dei due aspetta che tu tocchi **{{label recording.workoutNext}}**. La guida dice **{{label recording.workoutPressNext}}** accanto al passo e non mostra nessun conto alla rovescia.
- Una rampa mostra l'obiettivo raggiunto, quindi a metà di una rampa da 100 a 200 W la guida legge 150 W.
- Un obiettivo appare come l'ha scritto il piano e, per potenza e frequenza cardiaca, la cifra reale dalla tua soglia gli sta accanto, come `75% FTP (180 W)`. Un obiettivo di passo resta com'è scritto.

Quando salvi, Veloq conserva con l'attività quando ogni passo è iniziato e finito, e la sua scheda dei grafici li mostra sotto **{{label activityDetail.planSteps.title}}**. Vedi [dentro un'attività](../../activities-and-the-map/inside-an-activity/). Un taglio nel riepilogo sposta i passi con sé, come sposta i giri, e un passo tagliato per intero sparisce. Un passo che non hai raggiunto resta nell'elenco come **{{label activityDetail.planSteps.notReached}}**. Un piano molto lungo tiene i suoi passi senza le parole, e uno troppo lungo anche così non ne tiene nessuno. L'attività viene salvata comunque.

Un cambio di passo è mostrato sulla schermata di registrazione. La schermata di blocco mostra il passo attuale, il suo obiettivo e il tempo o la distanza che restano, come `Step 3 of 8 · 250–270 W · 2:40 left`: su Android nella notifica, su un iPhone nella Live Activity. Un passo senza tempo né distanza dice che aspetta te. Un cambio di passo non viene detto a voce. Ogni passo che finisce chiude un giro al proprio confine, quindi i giri corrispondono al piano. Il telefono vibra una volta a ogni cambio solo se accendi Vibrate at each step nella pagina Training plan, che resta spento finché non lo fai.

## Dare un'attività a una voce in seguito

Apri il giorno della voce dalla schermata Plan. Una sessione o una gara di oggi o di un giorno passato senza attività mostra **{{label weekPlan.chooseActivity}}**. Toccala e scegli dall'elenco. Prima vengono le attività del giorno della voce, poi i giorni più vicini, e le frecce scorrono l'elenco di una settimana. Non viene scelto nulla al posto tuo. Un tocco su una riga dà l'attività alla voce e chiude l'elenco.

Un'attività già su un'altra voce lo dice sulla sua riga, e prenderla la sposta: l'avviso nomina la voce da cui viene. Quando una voce ha un'attività, il suo menu offre **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** e **{{label weekPlan.removeActivity}}**, ognuno una sola modifica con un solo Undo. Togliere un'attività che intervals.icu aveva abbinato la lascia in nessun piano, quindi la prossima sincronizzazione non la riporta. Un abbinamento fatto da intervals.icu dice **{{label weekPlan.pairedOnSource}}**. Funziona allo stesso modo sulle tue voci e sugli allenamenti e le gare ricevuti dal calendario, e non viene inviato nulla a intervals.icu. Un'attività di un altro giorno resta nel suo giorno. Solo la voce la mostra come fatta.

## Scegliere la voce dall'attività

Un'attività che risponde a una voce del piano mostra una riga **{{label weekPlan.planRow}}** sotto le sue etichette, con il nome e il giorno della voce. Toccala per aprire quel giorno. Senza una voce la pagina non disegna nulla e non suggerisce nulla.

Il menu dell'attività ha **{{label weekPlan.addToPlan}}**, oppure **{{label weekPlan.changePlanEntry}}** quando ha una voce. L'elenco mostra le voci della settimana con il giorno dell'attività per primo, e le frecce scorrono la settimana. Una voce che ha già un'attività lo dice, e questa viene aggiunta accanto. In fondo, **{{label weekPlan.newFromActivity}}** prende il giorno, lo sport e il nome dell'attività e lascia vuoti tempo e distanza pianificati. **{{label weekPlan.notInPlan}}** compare solo quando l'attività ha una voce. Ogni scelta è una sola modifica con un solo Undo.

## Condividere i passi come file di allenamento

Apri una riga salvata del tuo piano settimanale che si legge come passi, e **{{label weekPlan.shareFit}}** li invia come file di allenamento FIT, che un'app o un dispositivo che legge file di allenamento può aprire. Le percentuali di una soglia diventano watt o battiti al minuto dalle tue soglie salvate. Un obiettivo che il file non può contenere viene lasciato fuori, e il pannello dice sopra il pulsante quale passo ha perso cosa: una rampa resta come il suo intervallo, un intervallo di zone come la sua prima zona, una percentuale senza soglia salvata viene scartata e le note oltre il campo vengono tagliate. Modifica la riga e salvala prima di condividere, perché il file è fatto dalla riga salvata.

## Una sessione di forza pianificata

Un allenamento di forza pianificato viene letto riga per riga. Una riga come `Squat 3x10 40 kg rest 90s` diventa un esercizio con tre serie da dieci, quaranta chili e un recupero di novanta secondi. Un intervallo come `3x8-12` pianifica il numero più basso. Una riga che Veloq non riesce a leggere viene tenuta come nota, così non si perde nulla. [Allenamenti di forza](../strength-workouts/) dice come viene registrata la sessione.

Il riepilogo di una sessione di forza ha la stessa riga **{{label recording.plan.row}}**, sotto il suo nome. La scelta viene conservata con la sessione, quindi una sessione che si salva da sola, dopo un nuovo avvio o una lunga attesa, risponde alla voce che hai scelto lì.

## Seguire un percorso salvato

Sulla schermata di registrazione, tocca una linea di percorso sulla mappa, oppure scegli **{{label recording.routeOverlay.title}}**. Veloq offre i tuoi percorsi salvati per quello sport che partono vicino a te, poi **{{label recording.routeOverlay.allRoutes}}**. Non viene seguito nulla finché non ne scegli uno, e una sezione non si può seguire.

Mentre segui, la schermata mostra la distanza rimasta. La prossima svolta è mostrata in anticipo, e l'uscita dal percorso è mostrata nel momento in cui accade, con una vibrazione su Android. Le indicazioni di svolta restano sullo schermo. [Seguire un percorso](../../routes-and-sections/following-a-route/) ha le regole per dentro, fuori e di nuovo dentro.
