---
title: Reanudar una grabación
description: Cada cuánto se guarda una grabación en curso, qué pasa cuando el teléfono cierra Veloq a mitad de una salida y cómo vuelve la actividad.
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

Un teléfono puede cerrar una app en cualquier momento: el ahorro de batería, una llamada, la falta de memoria. Veloq va anotando una grabación sobre la marcha para que una actividad no se pierda cuando eso pasa.

## Qué se escribe, y cuándo

Mientras grabas, Veloq guarda la actividad en el teléfono:

- cada {{fact recording.backupSeconds}} s,
- en cada cambio de estado, es decir, una pausa, una reanudación o una parada,
- en cada vuelta,
- y cuando la app deja la pantalla.

El temporizador se detiene cuando se detiene la pantalla. Fuera del primer plano, cada lote de posiciones del servicio de ubicación escribe la copia, y en interior lo hace cada lectura de sensor. Así que un cierre pierde como mucho un intervalo de la actividad, siempre que las escrituras lleguen. Si una falla, la pantalla de grabación lo dice, porque desde entonces un cierre perdería todo desde la última escritura que sí llegó.

El intervalo es de {{fact recording.backupSeconds}} s porque iOS le da a una app poco tiempo para terminar su trabajo después de salir de la pantalla.

{{diagram interrupted-ride-returns}}

## Cómo se te ofrece la actividad de vuelta

La próxima vez que abras la **pantalla de grabación**, y solo ahí, una tarjeta sobre el mapa pregunta **{{label recording.resumePrevious}}** y dice cuándo empezó la actividad y cuánto tiempo en movimiento tenía. Es una tarjeta y no una ventana emergente, así que la pantalla sigue usable mientras decides. Se te ofrece:

- **{{label recording.controls.resume}}**, que abre la actividad.
- **{{label recording.resumeLater}}**, que cierra la pregunta y conserva la actividad. El próximo arranque vuelve a preguntar.
- **{{label recording.discard}}**, que borra la copia.

Veloq solo pregunta mientras tienes la sesión iniciada y no hay otra grabación en curso. Una copia de una actividad que la biblioteca ya tiene, lo que significa que la actividad sí se guardó antes de que se cerrara la app, se borra en lugar de ofrecerse.

## En qué estado vuelve

Una actividad vuelve **en pausa**, y el tiempo desde su último guardado cuenta como tiempo en pausa, para que el hueco no se sume a tu tiempo en movimiento. Hay dos casos distintos:

- Una actividad que la **autopausa** había pausado sigue en autopausa, y se reanuda cuando arrancas, igual que habría hecho.
- Cuando Android vuelve a arrancar Veloq solo para entregar un lote de posiciones, una actividad que estaba grabando sigue grabando. Te estabas moviendo, y las posiciones traen sus propias horas.

Pulsar Reanudar continúa la misma actividad, con las mismas vueltas, los mismos campos de datos y la ruta que seguías.

## Avisarte fuera de la app

- **Android.** Si el sistema cerró el proceso, una notificación en el canal **{{label recording.interruptedNotice.channel}}** dice **{{label recording.interruptedNotice.title}}**, y que tocarla reanuda.
- **iPhone.** La Live Activity se refresca cada {{fact recording.liveActivityRefreshSeconds}} s mientras Veloq está vivo. Si pasa {{fact recording.liveActivityStaleSeconds}} s sin refrescarse, la tarjeta detiene su reloj. En una actividad con GPS, cuyas actualizaciones de ubicación mantienen despierto a Veloq, lee **{{label recording.interruptedNotice.card}}**. En una actividad en interior Veloq puede quedar suspendido en un teléfono bloqueado mientras graba, así que la tarjeta lee **{{label recording.interruptedNotice.cardPaused}}** y dice solo que sus actualizaciones se pausaron. Una tarjeta de levantamiento nunca dice que la grabación se detuvo, porque el motor guarda el levantamiento: conserva el ejercicio y la serie siguiente y solo quita la cuenta atrás del descanso. Una tarjeta que no dijera nada te mandaría a una app que había estado grabando todo el tiempo, así que el margen es amplio.
- Después de detener una actividad en un iPhone, la tarjeta mantiene sus cifras finales en la pantalla de bloqueo hasta {{fact recording.liveActivityEndedMinutes}} minutos, con el texto **{{label recording.endedCard}}**.

## Cerrar sesión a mitad de una salida

Una actividad pertenece al atleta que la empezó. Si cierras sesión durante una, Veloq la detiene y la guarda para ese atleta. Solo se vuelve a ofrecer cuando ese atleta inicia sesión, nunca a otra cuenta.
