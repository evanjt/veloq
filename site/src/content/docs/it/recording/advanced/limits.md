---
title: Limiti
description: Cosa la registrazione non fa, le cifre che la limitano e i punti in cui lo schermo in diretta e l'attività salvata possono differire.
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

Questi sono i confini della registrazione così com'è oggi, scritti perché tu non vada a cercare qualcosa che non c'è.

## Cosa non fa

- **Non parla.** Non c'è nessun coaching vocale. Un lettore di schermo legge gli avvisi, il banner dei parziali e l'inizio e la fine di un recupero, e Veloq non dice nulla di suo.
- **Non fa i giri da solo.** Un giro nasce dal pulsante **Lap** o dalla notifica Android. Il banner dei parziali che mostra ogni chilometro o miglio non è un giro e non viene scritto nel file.
- **Non segue una sezione.** Si possono seguire solo i tuoi percorsi salvati.
- **Non parte da solo da fuori dell'app.** Le azioni rapide dell'icona, il riquadro delle impostazioni rapide, una scorciatoia e il pulsante di un widget aprono Veloq con lo sport già scelto, e lo start lo premi sempre tu. Un tocco in tasca quindi non registra niente.
- **Non carica da nessun'altra parte che su intervals.icu.** Non scrive nulla su Garmin, Apple Salute o Health Connect.
- **Non prende la velocità da un sensore sulla ruota.** Un sensore di velocità e cadenza dà la sua cadenza. Le letture della ruota vengono lette e scartate.
- **Non dà una distanza a un'attività indoor**, a meno che un sensore da scarpa per la corsa non la mandi. Un'uscita sul rullo non ne ha.
- **Non controlla un rullo smart**, non registra gli intervalli battito per battito e non mostra la frequenza cardiaca nella schermata di blocco.
- **Non ha esercizi personalizzati** in un allenamento di forza, e un allenamento salvato non si può rinominare né eliminare dal telefono. Lo fai dal browser collegato.

## Cifre che la limitano

- Una lettura del sensore più vecchia di {{fact recording.sensorStaleSeconds}} s non viene registrata. Nel file un buco è scritto come nessuna lettura, mai come zero.
- L'importazione di un file di allenamento viene rifiutata oltre {{fact recording.workoutImportMaxSteps}} passi eseguiti, una volta scritte per esteso le ripetizioni.
- Un caricamento fallito viene ritentato {{fact recording.uploadRetries}} volte in tutto. L'attesa tra un tentativo e l'altro parte da {{fact recording.uploadBackoffSeconds}} s, raddoppia a ogni fallimento e smette di crescere a {{fact recording.uploadBackoffCapMinutes}} minuti. A riposo la coda ricontrolla ogni {{fact recording.uploadRestMinutes}} minuti. Dopo di che l'attività aspetta **Upload** in My recordings. Un'attività che intervals.icu rifiuta viene conservata, e lo dice.
- La copia sul telefono di un'attività se ne va quando il caricamento è confermato, cioè quando Veloq ha riletto l'attività caricata. L'attività resta nella libreria come attività sincronizzata.

## Dove lo schermo in diretta e l'attività salvata possono differire

- Il dislivello sul riquadro in diretta viene calcolato una lettura alla volta. La schermata di riepilogo, la registrazione salvata e il file caricato usano la cifra del motore.
- Le serie di riscaldamento compaiono sullo schermo in diretta ma non nel file né nel riepilogo.
- Un file di forza e un caricamento seguono le stesse regole di quelli di un'attività.
