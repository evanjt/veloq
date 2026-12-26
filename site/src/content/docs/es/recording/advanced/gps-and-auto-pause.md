---
title: GPS y autopausa
description: Cada cuánto se le pide una posición al teléfono, qué posiciones conserva Veloq, qué hace cuando se pierde la señal y cuándo se pausa sola una actividad.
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

Una actividad con GPS es una lista de posiciones, cada una con un punto, una hora y, normalmente, una precisión. Esta página dice cada cuánto pide Veloq una, cuáles conserva y cuándo una parada se convierte en pausa.

Casi todo esto se ajusta en **{{label recording.settings}}**, en los grupos **{{label recording.settingsGps}}** y **{{label recording.settingsAutoPause}}**. El filtro de precisión, el retardo de la autopausa y los umbrales de velocidad están tras una fila al final de la página, **{{label recording.fineTuning}}**, que muestra **{{label recording.fineTuningDefault}}** hasta que cambies uno de ellos.

## Cada cuánto se le pregunta al teléfono

**{{label recording.gpsMode}}** elige uno de tres preajustes. Cada uno nombra una precisión con la que trabajar para el servicio de ubicación del teléfono, y cuánto esperar entre posiciones.

| Preajuste | Precisión que se le pide al teléfono | Tiempo entre posiciones |
|---|---|---|
| {{label recording.gpsModes.high}} (el predeterminado) | La mejor que ofrece la plataforma para navegación | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Alta | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Equilibrada | {{fact recording.gpsIntervals.batterySaver}} s |

Ninguno filtra por distancia, así que el teléfono entrega una posición en cada intervalo te hayas movido o no. La autopausa y la vigilancia de la señal necesitan esas posiciones, y un filtro de distancia no enviaría ninguna mientras estás parado.

## Qué posiciones se conservan

Una posición se descarta cuando es:

- **Demasiado imprecisa.** Menos precisa que el **{{label recording.accuracyFilter}}**, que es {{fact recording.accuracyDefaultMetres}} m hasta que lo cambies. Puedes fijarlo de {{fact recording.accuracyBoundsMetres.min}} a {{fact recording.accuracyBoundsMetres.max}} m, en pasos de 5 m, o de 15 ft si usas unidades imperiales. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Una posición que no trae cifra de precisión se conserva, porque nada dice que sea imprecisa. Una posición mejor que {{fact recording.gpsGoodMetres}} m cuenta como buena en el indicador de señal.
- **Anterior al comienzo de la actividad**, que es una posición que el teléfono recordaba de antes o de otro lugar.
- **No más reciente que la última posición conservada.** La vigilancia en primer plano y la tarea en segundo plano pueden entregar las dos justo cuando la app deja la pantalla, y solo se usa la más reciente.
- **Demasiado lejana para ser cierta.** Mira la sección siguiente.

### La protección contra saltos

Un salto entre dos posiciones que implica más de una velocidad tope es ruido de GPS, un rebote en una pared o una primera posición que se ajustó a la calle equivocada, y se rechaza. El tope depende del deporte.

| Familia de deporte | Tope |
|---|---|
| Ciclismo, y cualquier deporte que no sea correr ni caminar | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Carrera | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Caminata | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Si {{fact recording.reanchorFixes}} posiciones rechazadas seguidas coinciden entre sí, la primera posición era la equivocada. El trazado sigue entonces desde el nuevo lugar y no suma distancia a través del salto, como con cualquier hueco.

### Distancia, velocidad y desnivel

La distancia es la suma de los tramos en línea recta entre posiciones conservadas. La velocidad en pantalla es ese tramo dividido por su tiempo. El desnivel en el mosaico en vivo es la media de tres lecturas de altitud, y una subida o bajada cuenta una vez que supera {{fact recording.elevationGainMetres}} m desde el último nivel contado. La pantalla de revisión, la grabación guardada y el archivo subido usan en cambio la cifra de desnivel del propio motor, así que el mosaico en vivo puede leer algo distinto de la salida terminada.

## Cuando se pierde la señal

Veloq vigila si hay un hueco en las posiciones.

- **Una actividad que no ha tenido ninguna posición desde que empezó** muestra un aviso a los {{fact recording.gpsWarningSeconds}} s, y a los {{fact recording.gpsAlertSeconds}} s el aviso suma botones: **{{label recording.gpsAlertStop}}**, y una acción que va a la causa: abrir los ajustes del teléfono, activar la ubicación o permitir la ubicación precisa. Nombra la causa si la conoce: la ubicación desactivada en el teléfono, o solo la ubicación aproximada concedida. Está arriba en la pantalla de grabación y nunca la tapa, así que la actividad sigue a la vista y **{{label recording.controls.pause}}** sigue a mano. Ciérralo para seguir sin GPS. Cuando el permiso es aproximado, ese aviso se muestra al principio, y el posterior no se repite.
- **Una señal perdida más tarde en la actividad** muestra el aviso a los {{fact recording.gpsWarningSeconds}} s sin posición, y ninguna alerta. El aviso desaparece cuando vuelve una posición.

Un permiso de ubicación rechazado pausa la actividad. Con un permiso aproximado se descarta cada posición, porque la ubicación aproximada es demasiado burda para dibujar un trazado. Android puede activar la ubicación, o mejorar el permiso, desde dentro de la app. iOS solo puede abrir sus propios Ajustes.

## Autopausa

La autopausa viene activada, y solo funciona en una actividad con GPS. Detiene el reloj cuando no te mueves, y lo arranca de nuevo cuando te mueves.

{{diagram auto-pause-decides}}

### Qué cuenta como parada

La velocidad de parada depende de la familia del deporte. Abre **{{label recording.fineTuning}}** y cámbiala en **{{label recording.settingsAutoPauseThreshold}}**, de {{fact recording.autoPauseSpeedBoundsKmh.min}} a {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Familia de deporte | Velocidad de parada |
|---|---|
| Ciclismo | menos de {{fact recording.autoPauseKmh.cycling}} km/h |
| Carrera | menos de {{fact recording.autoPauseKmh.running}} km/h |
| Caminata y cualquier otro deporte | menos de {{fact recording.autoPauseKmh.walking}} km/h |

Un deporte que no es ciclismo ni carrera toma la cifra más baja. Si fuera demasiado alta, una velocidad de parada quitaría movimiento real de un promedio. Si fuera demasiado baja, solo conservaría la deriva.

### Cuánto tiempo, y cómo se reanuda

- La velocidad tiene que mantenerse por debajo de la velocidad de parada durante la **{{label recording.autoPauseDelay}}**, {{fact recording.autoPauseWaitSeconds}} s por defecto, que puedes fijar de {{fact recording.autoPauseWaitBoundsSeconds.min}} a {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Nunca se activa antes de tu primer movimiento. Un ciclista que todavía se está enganchando al inicio no se pausa.
- La pausa se fecha en el momento en que paraste, no en el que Veloq lo notó, así que la espera no cuenta como tiempo en movimiento.
- Se reanuda cuando llegas a {{fact recording.autoPauseResumeFactor}} veces la velocidad de parada. La separación entre las dos está para que el ruido de velocidad alrededor del umbral no pause y reanude la actividad una y otra vez.
- Una pausa que hiciste tú nunca se reanuda por ti. Solo una pausa que hizo la autopausa termina cuando te pones en marcha.
- Si desactivas la autopausa mientras te ha pausado, esa pausa pasa a ser tuya, y termina cuando pulsas **{{label recording.controls.resume}}**.
