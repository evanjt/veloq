---
title: GPS e pausa automatica
description: Ogni quanto si chiede una posizione al telefono, quali posizioni tiene Veloq, cosa fa quando il segnale se ne va e quando un'attività si mette in pausa da sola.
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

Un'attività GPS è un elenco di rilevamenti, ciascuno con una posizione, un orario e di solito una precisione. Questa pagina spiega ogni quanto Veloq ne chiede uno, quali tiene e quando una sosta diventa una pausa.

Quasi tutto si imposta sotto **{{label recording.settings}}**, nei gruppi **{{label recording.settingsGps}}** e **{{label recording.settingsAutoPause}}**. Il filtro di precisione, il ritardo dell'auto-pausa e le soglie di velocità stanno dietro un'unica riga in fondo alla pagina, **{{label recording.fineTuning}}**, che mostra **{{label recording.fineTuningDefault}}** finché non ne cambi una.

## Ogni quanto si chiede la posizione

**{{label recording.gpsMode}}** sceglie uno di tre profili. Ognuno indica la precisione con cui deve lavorare il servizio di localizzazione del telefono e quanto aspettare tra un rilevamento e l'altro.

| Profilo | Precisione richiesta al telefono | Tempo tra i rilevamenti |
|---|---|---|
| {{label recording.gpsModes.high}} (il predefinito) | Il meglio che la piattaforma offre per la navigazione | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Alta | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Bilanciata | {{fact recording.gpsIntervals.batterySaver}} s |

Nessuno filtra per distanza, quindi il telefono consegna un rilevamento a ogni intervallo, che tu ti sia mosso o no. La pausa automatica e il controllo del segnale hanno bisogno di quei rilevamenti, e un filtro di distanza non ne manderebbe nessuno mentre stai fermo.

## Quali rilevamenti vengono tenuti

Un rilevamento viene scartato quando è:

- **Troppo impreciso.** Meno preciso del **{{label recording.accuracyFilter}}**, che vale {{fact recording.accuracyDefaultMetres}} m finché non lo cambi. Puoi impostarlo da {{fact recording.accuracyBoundsMetres.min}} a {{fact recording.accuracyBoundsMetres.max}} m, a passi di 5 m, o di 15 ft se usi le unità imperiali. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Un rilevamento senza valore di precisione viene tenuto, perché nulla dice che sia impreciso. Un rilevamento migliore di {{fact recording.gpsGoodMetres}} m conta come buono nell'indicatore del segnale.
- **Datato prima dell'inizio dell'attività**, cioè una posizione che il telefono ricordava da prima o da un altro posto.
- **Non più recente dell'ultimo rilevamento tenuto.** Il controllo in primo piano e l'attività in background possono consegnare entrambi nel momento in cui l'app lascia lo schermo, e si usa solo il più recente.
- **Troppo lontano per essere vero.** Vedi la sezione successiva.

### La guardia contro i salti

Un salto tra due rilevamenti che implica più di una velocità limite è rumore GPS, un rimbalzo contro un muro o un primo rilevamento agganciato alla strada sbagliata, e viene rifiutato. Il limite dipende dallo sport.

| Famiglia di sport | Limite |
|---|---|
| Ciclismo, e ogni sport che non sia corsa o camminata | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Corsa | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Camminata | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Se {{fact recording.reanchorFixes}} rilevamenti rifiutati di fila concordano tra loro, era sbagliata la prima posizione. La traccia allora riparte dal nuovo punto e non aggiunge distanza attraverso il salto, come per qualunque buco.

### Distanza, velocità e dislivello

La distanza è la somma dei tratti in linea retta tra i rilevamenti tenuti. La velocità sullo schermo è quel tratto diviso per il suo tempo. Il dislivello sul riquadro in diretta è la media di tre letture di altitudine, e una salita o una discesa conta quando supera {{fact recording.elevationGainMetres}} m dall'ultimo livello contato. La schermata di riepilogo, la registrazione salvata e il file caricato usano invece la cifra del motore per il dislivello, quindi il riquadro in diretta può leggere un po' diverso dall'uscita finita.

## Quando il segnale se ne va

Veloq controlla se nei rilevamenti si apre un buco.

- **Un'attività che non ha avuto nessun rilevamento dall'inizio** mostra un banner dopo {{fact recording.gpsWarningSeconds}} s, e dopo {{fact recording.gpsAlertSeconds}} s il banner si arricchisce di pulsanti: **{{label recording.gpsAlertStop}}**, e un'azione che va alla causa: aprire le impostazioni del telefono, attivare la posizione o consentire la posizione precisa. Se la conosce, ne indica la causa: posizione disattivata sul telefono, o concessa solo la posizione approssimativa. Sta in cima alla schermata di registrazione e non la copre mai, così l'attività resta in vista e **{{label recording.controls.pause}}** resta a portata. Chiudilo per continuare senza GPS. Quando il permesso è approssimativo, quel banner compare subito all'inizio e il successivo non viene ripetuto.
- **Un segnale perso più avanti nell'attività** mostra il banner dopo {{fact recording.gpsWarningSeconds}} s senza un rilevamento, e nessun avviso. Il banner sparisce quando torna un rilevamento.

Un permesso di posizione rifiutato mette in pausa l'attività. Con un permesso approssimativo ogni rilevamento viene scartato, perché la posizione approssimativa è troppo grossolana per disegnare una traccia. Android può attivare la posizione, o migliorare il permesso, dall'interno dell'app. iOS può solo aprire le proprie Impostazioni.

## Pausa automatica

La pausa automatica è attiva di default e funziona solo per un'attività GPS. Ferma il cronometro quando non ti muovi e lo fa ripartire quando ti muovi.

{{diagram auto-pause-decides}}

### Cosa conta come sosta

La velocità di sosta dipende dalla famiglia di sport. Apri **{{label recording.fineTuning}}** e cambiala sotto **{{label recording.settingsAutoPauseThreshold}}**, da {{fact recording.autoPauseSpeedBoundsKmh.min}} a {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Famiglia di sport | Velocità di sosta |
|---|---|
| Ciclismo | sotto {{fact recording.autoPauseKmh.cycling}} km/h |
| Corsa | sotto {{fact recording.autoPauseKmh.running}} km/h |
| Camminata e ogni altro sport | sotto {{fact recording.autoPauseKmh.walking}} km/h |

Uno sport che non sia ciclismo o corsa prende la cifra più bassa. Se fosse troppo alta, la velocità di sosta toglierebbe movimento vero da una media. Se fosse troppo bassa, terrebbe solo la deriva.

### Quanto aspettare, e come riparte

- La velocità deve restare sotto quella di sosta per il **{{label recording.autoPauseDelay}}**, {{fact recording.autoPauseWaitSeconds}} s di default, che puoi impostare da {{fact recording.autoPauseWaitBoundsSeconds.min}} a {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Non scatta mai prima del tuo primo movimento. Un ciclista che sta ancora agganciando i pedali alla partenza non viene messo in pausa.
- La pausa è datata a quando ti sei fermato, non a quando Veloq se n'è accorto, quindi l'attesa non conta come tempo in movimento.
- Riparte quando raggiungi {{fact recording.autoPauseResumeFactor}} volte la velocità di sosta. Il divario tra le due serve a evitare che il rumore di velocità attorno alla soglia metta in pausa e riavvii l'attività di continuo.
- Una pausa fatta da te non viene mai ripresa al tuo posto. Solo una pausa creata dalla pausa automatica finisce da sola quando riparti.
- Se disattivi la pausa automatica mentre ti ha messo in pausa, quella pausa diventa tua e finisce quando premi **{{label recording.controls.resume}}**.
