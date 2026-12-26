---
title: Límites
description: Lo que la grabación no hace, las cifras que la limitan y los lugares donde la pantalla en vivo y la actividad guardada pueden diferir.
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

Estos son los bordes de la grabación tal como está, anotados para que no busques algo que no existe.

## Lo que no hace

- **No habla.** No hay entrenamiento por voz. Un lector de pantalla lee los avisos, el aviso de parcial y el inicio y el final de un descanso, y Veloq no dice nada por su cuenta.
- **No marca vueltas por sí sola.** Una vuelta viene del botón **Lap** o de la notificación de Android. El aviso de parcial que muestra cada kilómetro o milla no es una vuelta y no se escribe en el archivo.
- **No sigue una sección.** Solo se pueden seguir tus propias rutas guardadas.
- **No empieza sola desde fuera de la app.** Las acciones rápidas del icono, el mosaico de ajustes rápidos, un atajo y un botón de widget abren Veloq con el deporte elegido, y todavía pulsas Iniciar. Así que un toque en el bolsillo no graba nada.
- **No sube a ningún sitio salvo intervals.icu.** No se escribe nada en Garmin, Apple Health ni Health Connect.
- **No toma la velocidad de un sensor de rueda.** Un sensor de velocidad y cadencia da su cadencia. Sus lecturas de rueda se leen y se descartan.
- **No da distancia a una actividad en interior** salvo que un sensor de pie de carrera la envíe. Una salida en rodillo no tiene ninguna.
- **No controla un rodillo inteligente**, y no graba intervalos entre latidos, ni la frecuencia cardiaca en la pantalla de bloqueo.
- **No tiene ejercicios personalizados** en un entrenamiento de fuerza, y un entrenamiento guardado no se puede renombrar ni borrar en el teléfono. Eso se hace en el navegador vinculado.

## Cifras que la limitan

- Una lectura de sensor de más de {{fact recording.sensorStaleSeconds}} s no se graba. En el archivo un hueco se escribe como ausencia de lectura, nunca como cero.
- La importación de un archivo de entrenamiento se rechaza por encima de {{fact recording.workoutImportMaxSteps}} pasos ejecutados, una vez escritas sus repeticiones.
- Una subida fallida se intenta {{fact recording.uploadRetries}} veces en total. La espera entre intentos empieza en {{fact recording.uploadBackoffSeconds}} s, se duplica con cada fallo y deja de crecer a los {{fact recording.uploadBackoffCapMinutes}} minutos. En reposo la cola vuelve a mirar cada {{fact recording.uploadRestMinutes}} minutos. Después la actividad espera a **Upload** en Mis grabaciones. Una actividad que intervals.icu rechaza se conserva, y lo dice.
- La copia de una actividad en el teléfono se va cuando se confirma la subida, cuando Veloq ha vuelto a leer la actividad subida. La actividad queda en la biblioteca como la actividad sincronizada.

## Dónde pueden diferir la pantalla en vivo y la actividad guardada

- El desnivel en el mosaico en vivo se calcula lectura a lectura. La pantalla de revisión, la grabación guardada y el archivo subido usan la cifra del motor.
- Las series de calentamiento están en la pantalla en vivo pero no en el archivo ni en el resumen.
- Un archivo de fuerza y una subida siguen las mismas reglas que los de una actividad.
