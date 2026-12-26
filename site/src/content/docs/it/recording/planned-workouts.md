---
title: Allenamenti pianificati e percorsi
description: Avviare un allenamento dal tuo calendario intervals.icu, come girano i passi e seguire un percorso salvato mentre registri.
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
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
    proof: src/app/sheets/plan-line.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Se pianifichi l'allenamento in intervals.icu, Veloq può avviare il piano per te. Una libreria senza calendario (solo file, Garmin o un archivio salute) non ha allenamenti pianificati da offrire.

## Partire da un piano

Apri **{{label recording.startActivity}}**. Gli allenamenti pianificati di oggi sono elencati lì. Tocca **{{label recording.startWithPlan}}** accanto a uno e il piano viene collegato. La registrazione parte nello sport dell'allenamento, a meno che su quella schermata tu non abbia scelto uno sport diverso della stessa famiglia, ciclismo o corsa. Quindi **{{label activityTypes.VirtualRide}}** su un giro pianificato mantiene il piano al coperto e **{{label activityTypes.Treadmill}}** su una corsa pianificata fa lo stesso. Qualsiasi altra scelta, o nessuna, lascia stare lo sport dell'allenamento, e uno sport che è solo quello predefinito non cambia mai un piano.

{{walk feed-record}}

Veloq copia il piano quando parti. Se a metà cambi l'allenamento in intervals.icu, la registrazione tiene la copia con cui è iniziata. L'attività finita viene abbinata all'evento del calendario quando viene caricata.

## Partire da una riga del tuo piano settimanale

Le sessioni e le gare del tuo piano settimanale per oggi, e quelle senza giorno, sono elencate sotto gli allenamenti del calendario con lo stesso **{{label recording.startWithPlan}}**. Una nota, un tempo libero o un obiettivo è qualcosa da leggere, non da avviare, quindi non lo è mai. Un allenamento di forza salvato o una sessione copiata parte dalle sue serie e qualsiasi altra riga avvia una semplice registrazione del suo sport, o dello sport che hai scelto della stessa famiglia, come sopra. Quando salvi, l'attività viene unita alla riga, e una riga da cui hai già registrato non viene offerta di nuovo. Scartare la registrazione lascia la riga com'era. La riga non viene mai inviata a intervals.icu: solo un allenamento del calendario viene abbinato al caricamento.

### I passi in una riga

Quando le parole di una riga si leggono come passi per il suo sport, come `4x8min hard, 2min easy`, il pannello elenca i passi con i loro tempi e le loro distanze sotto il testo, accanto a **Follow these steps**. L'interruttore è spento per una riga nuova. Se è acceso, una registrazione avviata dalla riga fa girare quei passi come quelli di un allenamento del calendario. Una riga le cui parole non si leggono come passi, un allenamento di forza salvato e uno sport senza lettura restano testo e non mostrano né l'elenco né l'interruttore. Cambiare le parole in modo che si leggano diversamente rimette l'interruttore su spento.

Un obiettivo nelle parole diventa l'obiettivo del passo. Così `4x8min @ 95-100%, 2min easy` in un giro in bici segue quattro passi da 8 minuti al 95-100 % dell'FTP, e la registrazione mostra la barra dei passi. Veloq legge `% FTP`, i watt, una zona di potenza, `% LTHR`, `% FC max`, i bpm, una zona di frequenza cardiaca e un passo come `4:30/km`. Una percentuale o una zona senza misura indicata è potenza, e solo in bici. Una percentuale è convertita in watt o bpm dalla soglia salvata per lo sport. Senza soglia salvata, la percentuale resta da sola. Le parole che nominano due obiettivi, o uno che Veloq non sa collocare, restano parole.

## Come girano i passi

- Un passo a tempo scorre alla rovescia sul cronometro del movimento, quindi una pausa non lo consuma.
- Un passo a distanza finisce quando l'hai percorsa.
- Un passo senza nessuno dei due aspetta che tu tocchi **Next step**.
- Un obiettivo appare come l'ha scritto il piano e, per potenza e frequenza cardiaca, la cifra reale dalla tua soglia gli sta accanto, come `75% FTP (180 W)`. Un obiettivo di passo resta com'è scritto.

Un cambio di passo è mostrato sulla schermata di registrazione. Non viene detto a voce, non vibra e non compare nella schermata di blocco, e non chiude un giro.

## Una sessione di forza pianificata

Un allenamento di forza pianificato viene letto riga per riga. Una riga come `Squat 3x10 40 kg rest 90s` diventa un esercizio con tre serie da dieci, quaranta chili e un recupero di novanta secondi. Un intervallo come `3x8-12` pianifica il numero più basso. Una riga che Veloq non riesce a leggere viene tenuta come nota, così non si perde nulla. [Allenamenti di forza](../strength-workouts/) dice come viene registrata la sessione.

## Seguire un percorso salvato

Sulla schermata di registrazione, tocca una linea di percorso sulla mappa, oppure scegli **{{label recording.routeOverlay.title}}**. Veloq offre i tuoi percorsi salvati per quello sport che partono vicino a te, poi **{{label recording.routeOverlay.allRoutes}}**. Non viene seguito nulla finché non ne scegli uno, e una sezione non si può seguire.

Mentre segui, la schermata mostra la distanza rimasta. La prossima svolta è mostrata in anticipo, e l'uscita dal percorso è mostrata nel momento in cui accade, con una vibrazione su Android. Le indicazioni di svolta restano sullo schermo. [Seguire un percorso](../../routes-and-sections/following-a-route/) ha le regole per dentro, fuori e di nuovo dentro.
