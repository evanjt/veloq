---
title: Sonno e benessere
description: Da dove arrivano HRV, frequenza cardiaca a riposo, sonno, peso, passi e dati Garmin, come si lisciano le linee di tendenza e come scegliere una fonte.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Sotto il grafico della forma c'è una scheda su come sta il tuo corpo: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** e **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Se niente fornisce a Veloq dati di benessere, la scheda non c'è proprio. Scegli un intervallo e ogni riga mostra minimo, massimo e media. Trascina per leggere un giorno.

## Da dove arriva ogni dato

Quattro cose possono fornire il benessere: intervals.icu, una connessione Garmin, Health Connect su Android e Apple Health su iPhone e iPad. Per ogni giorno, Veloq prende ogni dato dalla **prima fonte nel tuo ordine che lo ha**. L'HRV può arrivare da Garmin mentre il peso arriva da intervals.icu nello stesso giorno. Il peso legge anche i file di attività che hai importato, dopo le quattro fonti.

Per impostazione predefinita l'ordine è intervals.icu, Garmin, Health Connect, Apple Health. Con due o più connettori attivi, nella schermata Account compare il controllo **{{label sources.wellnessOrder.title}}**. Sposta un connettore su o giù, oppure imposta **{{label sources.wellnessOrder.useFrom}}** su un solo connettore.

Cosa può dare ciascuno:

- **Garmin** (serve la tua chiave Garmin): frequenza cardiaca a riposo, HRV come media dell'ultima notte, sonno, punteggio del sonno, peso, grasso corporeo, VO2max e passi. Solo Garmin dà anche Body Battery, il suo stress, la respirazione e il pulsossimetro.
- **Health Connect** (Android): frequenza cardiaca a riposo, HRV, sonno e peso.
- **Apple Health** (iPhone e iPad): frequenza cardiaca a riposo, HRV, sonno, peso e passi.
- **intervals.icu** è l'unica fonte di dolori muscolari, fatica, stress, umore e motivazione.

## Passi e dati Garmin

Sotto le cinque misure la scheda aggiunge una riga per ognuno di questi dati che i tuoi giorni contengono: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** e **{{label wellness.pulseOx}}**. Una riga senza nessun dato nell'intervallo viene omessa. Trascina su un giorno e la scheda dice da dove vengono i passi e il VO2max di quel giorno, e quali dati sono di Garmin.

**{{label wellness.garminStress}}** è ciò che ha misurato l'orologio. Non è il punteggio di stress che registri tu su intervals.icu, e i due non condividono mai una riga. Gli stessi dati compaiono quando selezioni un giorno sul calendario delle attività.

## L'HRV non è un solo numero

Garmin, Apple Health e gli altri misurano l'HRV in modi diversi. Veloq etichetta ciascuno ("HRV, media notturna", "HRV per SDNN"). Se le tue fonti cambiano metodo a metà strada, ogni lettura resta disegnata, ma la linea si spezza dove cambia il metodo, e il lisciamento non attraversa mai la rottura. L'intervallo e la media accanto alla riga riguardano il metodo del giorno mostrato.

## Lisciamento

Le letture giornaliere sono rumorose. Tocca il chip del lisciamento per scegliere **{{label wellness.smoothingNone}}**, una finestra da 3 a 28 giorni, oppure **{{label wellness.smoothingAuto}}**. Auto non liscia per una settimana e si allarga con l'intervallo. La linea è lisciata, ma quando trascini su un giorno la lettura è quella propria di quel giorno.

## Frecce nel riepilogo

Nella scheda di riepilogo e nel widget, una freccia confronta oggi con la lettura più vicina di un giorno prima (una settimana per il peso). Servono letture precedenti con cui confrontare, e ignora i cambiamenti troppo piccoli per voler dire qualcosa: 2 ms di HRV, 1 bpm di frequenza cardiaca a riposo, 0,3 kg di peso. Peso, fatica e forma non risultano mai migliori o peggiori.
