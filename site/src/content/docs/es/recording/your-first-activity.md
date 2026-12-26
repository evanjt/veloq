---
title: Tu primera actividad
description: Iniciar una grabación desde el feed, qué muestra la pantalla mientras te mueves y qué pasa con ella cuando paras.
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

No necesitas un reloj ni un sensor para grabar. El GPS del móvil basta para una caminata, una carrera o una salida en bici, y la misma pantalla registra una sesión en interior o un partido de tenis.

## Empezar

Toca el botón redondo en la pestaña **{{label navigation.feed}}**. Abre **{{label recording.startActivity}}**.

{{walk feed-record}}

Elige un deporte en los chips. Los últimos que usaste salen primero, y **{{label recording.moreSports}}** muestra la lista completa. Un deporte pertenece a uno de tres modos:

- **Con GPS** (distancia, velocidad y un mapa).
- **En interior** (rodillo, cinta, piscina): no hace falta GPS, y las cifras salen de los sensores si los tienes.
- **Registrado a mano**: el botón de inicio abre un formulario en lugar de un reloj. La duración que escribes termina en el momento en que tocas **{{label recording.continue}}**, así que la actividad empieza esa duración antes.

Luego toca el botón de inicio, que lleva el nombre del deporte que va a empezar.

Si no has iniciado sesión en nada, la pantalla de grabación te pide que lo hagas primero. Una biblioteca con inicio de sesión de Garmin, solo con archivos o la demo también puede grabar. En esos casos la actividad se queda en el móvil, porque Veloq no tiene adónde enviarla.

## Mientras te mueves

La pantalla muestra el reloj y las cifras del deporte, y un mapa si la actividad usa GPS. Mientras no elijas otra cosa, las cifras son las que pueden llenar tus sensores emparejados y la propia grabación: velocidad o ritmo, distancia, tiempo en movimiento y desnivel, con frecuencia cardiaca, potencia y cadencia cuando un sensor las aporta. Mantén pulsada una cifra para cambiar cuáles se ven. Un cambio que haces en una actividad de ciclismo se queda en el ciclismo, y las carreras guardan el suyo. Pausa, vuelta y terminar están en la misma pantalla, y un bloqueo evita que el bolsillo termine la sesión. Bloquea el móvil o cambia a otra app y la grabación sigue. Toca **{{label recording.returnToRecording}}** en cualquier pantalla para volver a ella.

[GPS y pausa automática](../advanced/gps-and-auto-pause/) explica cómo se filtra la posición y cuándo una parada se convierte en pausa.

## Cuando paras

**{{label recording.reviewActivity}}** rellena un nombre a partir de la hora del día y el deporte. Ponle un tipo y notas. Si paraste tarde en un trazado GPS, toca **{{label recording.trim}}** en el mapa para recortar los extremos. Luego guarda, reanuda o descarta.

Veloq guarda primero en el móvil. La primera vez que un guardado podría subirse, pregunta **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** activa la subida automática, y **{{label recording.autoUploadQuestionKeep}}** deja tus grabaciones en el móvil hasta que envíes una tú.

Cuando intervals.icu confirma una subida, Veloq vuelve a leer la actividad y quita su propia grabación. Lo que queda es la actividad sincronizada en tu biblioteca, no una segunda copia.

## Si se corta

Una grabación se respalda mientras corre. Si el móvil se reinicia o el sistema cierra Veloq, abre la pantalla de grabación y te ofrecerá reanudar. Mira [reanudar una grabación](../advanced/resuming-a-recording/).
