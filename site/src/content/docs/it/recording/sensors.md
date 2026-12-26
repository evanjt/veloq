---
title: Sensori
description: Abbinare una fascia cardio, un misuratore di potenza o un sensore di cadenza, e cosa fa Veloq quando due di loro inviano la stessa cosa.
sidebar:
  order: 3
translatedFrom: f0424948bdaef00960911befd0d60ee145959844
claims:
  - says: Veloq reads heart rate, cycling power, cycling speed and cadence, and running speed and cadence sensors over Bluetooth LE.
    proof: src/features/sensors/lib/gatt.ts
  - says: The wheel speed and distance of a cycling speed and cadence sensor are not recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: A sensor that is connected and sends nothing is flagged, and one fresh reconnect is tried while the sensor is still sending its signal.
    proof: src/features/sensors/lib/connectionHealth.ts
  - says: When two sensors send the same kind of reading, one is recorded, and the athlete picks which.
    proof: src/features/sensors/lib/sensorSource.ts
  - says: A reading older than a few seconds is no longer used as the current value.
    proof: src/features/recording/lib/sensorSamples.ts
  - says: The demo has simulated heart rate, power and cadence sensors.
    proof: src/features/sensors/lib/simulatedSensors.ts
---

Un sensore dà a una registrazione ciò che un telefono non può misurare: la tua frequenza cardiaca, la tua potenza, la tua cadenza. Veloq parla con loro via Bluetooth, quindi sul sensore non c'è niente da installare.

## Abbinarne uno

Apri **{{label navigation.settings}}**, poi **{{label sensors.title}}** sotto **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Prima sveglia il sensore: indossa la fascia, o gira le pedivelle. Poi tocca **{{label sensors.scan}}**, e **{{label sensors.pair}}** accanto al tuo. I sensori abbinati si riconnettono da soli quando avvii una registrazione. Un riquadro di frequenza cardiaca, potenza o cadenza compare di default solo quando è abbinato un sensore che lo fornisce, e torna al prossimo avvio dopo l'abbinamento. Puoi anche toccare il chip del sensore nella schermata di registrazione.

## Cosa può leggere

| Sensore | Veloq registra |
|---|---|
| Frequenza cardiaca | Frequenza cardiaca. Non gli intervalli battito per battito. |
| Potenza ciclismo | Potenza e cadenza. |
| Velocità e cadenza ciclismo | Cadenza. Non la velocità della ruota né la distanza. |
| Velocità e cadenza corsa | Cadenza di corsa, e velocità in una corsa indoor. |

Non c'è controllo di un rullo smart, e niente ANT+. Il livello della batteria di un sensore viene mostrato una volta, quando si connette.

## Due sensori, una lettura

Se due sensori inviano la stessa cosa, ad esempio una fascia e un orologio che mandano entrambi la frequenza cardiaca, Veloq ne registra uno. Tocca la riga che dice "Record heart rate from" e il nome dell'altro sensore per cambiare.

## Quando non si connette

- **Il Bluetooth è spento.** Veloq te lo dice e, su Android, si offre di accenderlo.
- **Permesso.** Android 12 e successivi chiede i dispositivi nelle vicinanze. Android 11 e precedenti richiede il permesso di posizione, con la posizione attiva, perché è così che quelle versioni trovano i dispositivi Bluetooth. Un iPhone chiede il Bluetooth la prima volta.
- **Connesso, nessun dato.** Lo stato dice **{{label sensors.status.noData}}** dopo una breve attesa senza letture. Se il sensore sta ancora inviando il segnale, Veloq si riconnette una volta. Alcuni sensori vogliono la trasmissione attivata, e il messaggio dice quale.

Una lettura più vecchia di {{fact recording.sensorStaleSeconds}} secondi non viene più usata come valore attuale, quindi una fascia che perde il segnale non continua a mostrare l'ultimo battito.

Nella demo i sensori sono simulati, così vedi i riquadri riempirsi senza alcun hardware.
