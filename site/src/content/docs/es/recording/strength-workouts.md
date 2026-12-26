---
title: Entrenamientos de fuerza
description: Grabar una sesión de pesas serie por serie, descansar entre series, configurar tus barras y discos, y llevar entrenamientos adentro y afuera.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Una sesión de fuerza se graba serie por serie, no como un reloj y un mapa. Veloq guarda el peso, las repeticiones y el descanso de cada serie, y la frecuencia cardíaca si tienes un sensor vinculado.

## Empezar

Abre **{{label recording.startActivity}}**, elige Weight Training y empiézalo. La pantalla de inicio ofrece:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, que guarda un entrenamiento sin iniciarlo. Mira más abajo.
- **{{label recording.startWithPlan}}**, cuando tu calendario tiene un entrenamiento de fuerza para hoy.
- **{{label strength.recorder.logPast}}**, un formulario para una sesión que no grabaste en vivo.
- **{{label strength.recorder.import}}**, para un archivo de entrenamiento.
- Una lista de tus entrenamientos recientes, para repetirlos. Dos sesiones con los mismos ejercicios cuentan como una sola entrada.
- **{{label strength.recorder.savedWorkouts}}** y **{{label strength.recorder.removedWorkouts}}**, que puedes restaurar. Un entrenamiento guardado se puede iniciar y compartir desde el teléfono. Renombrarlo o borrarlo se hace en el navegador vinculado, no en el teléfono.

{{gallery strength-start history}}

## Armar un entrenamiento

**{{label strength.build.title}}** lista tus ejercicios en orden. Cada ejercicio tiene sus series, y un toque en una serie abre sus repeticiones o tiempo, peso y calentamiento en un teclado. **{{label strength.recorder.addExercise}}** abre el selector de ejercicios. Dos botones suben o bajan un ejercicio, y **{{label strength.recorder.groupWithNext}}** lo agrupa con el siguiente. El descanso tras un ejercicio, o tras su grupo, tiene su propio selector. Nada requiere arrastrar.

Cada serie que armas es una serie planificada. Nada está hecho hasta que lo haces. Un entrenamiento guardado necesita un nombre, y aparece bajo **{{label strength.recorder.savedWorkouts}}**.

La misma página se abre desde una entrada del plan en un día de Weight Training: **{{label weekPlan.buildWorkout}}** arma la copia propia de la entrada, y **{{label strength.build.saveForReuse}}** además la guarda como entrenamiento guardado. Cambiar después un entrenamiento guardado nunca cambia una entrada que se armó a partir de él. El tiempo de la entrada queda en blanco a menos que lo escribas, pues Veloq no lo calcula a partir de las series.

## Durante el entrenamiento

Cada ejercicio tiene una fila por serie: el peso, las repeticiones y una marca. Toca una cifra para escribirla y toca la marca cuando termines la serie. Un cambio en una serie se traslada a las series de abajo que tenían el mismo valor. El menú de una serie la marca como calentamiento, como lado izquierdo o derecho, o la hace a continuación. El menú de un ejercicio fija su descanso, lo quita o lo agrupa con el de arriba o el de abajo.

Dos ejercicios agrupados forman una **{{label strength.recorder.superset}}**, y tres o más forman un **{{label strength.recorder.circuit}}**. Se alternan serie por serie, y el descanso espera al final de la ronda.

Un ejercicio que añades trae las series de la última sesión que lo tuvo, marcadas con hace cuánto fue, así que partes de lo que hiciste. Un ejercicio nuevo para ti empieza con una serie en blanco.

{{gallery strength-live-workout mid-set}}

La barra de abajo nombra la serie en curso. Durante un descanso hace la cuenta atrás, con un botón para alargarlo o acortarlo y otro para empezar la serie siguiente.

Cuando terminas una serie, su hoja muestra la cuenta que hiciste y cuenta hacia atrás en su botón de confirmar desde {{fact recording.setConfirmSeconds}}. Si no la tocas, la cuenta se confirma cuando la cuenta atrás llega a cero. Un toque en la hoja detiene la cuenta atrás y la serie espera a que la confirmes.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** muestra una serie a la vez en letra grande, con la cuenta atrás del descanso y los músculos trabajados. Su botón de contraer en la esquina de abajo, o Atrás, te devuelve al entrenamiento completo con la misma serie en curso.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

En Android, un reloj Garmin con el campo de datos de Veloq sigue el entrenamiento contigo. Recibe el plan cuando empieza el entrenamiento y después de cada cambio que haces en el teléfono, y una pulsación de vuelta en el reloj marca también la serie aquí. Una pequeña marca de reloj en el encabezado dice si el reloj está conectado, si sigue esperando el plan o si ya no responde. **{{label strength.watch.undo}}** deshace la última pulsación del reloj y devuelve el reloj atrás con ella. Sin reloj, nada cambia. Una serie que el reloj envía tarde cuenta igual: llega al entrenamiento incluso después de que lo detuviste o terminaste en el teléfono, y un entrenamiento que descartas aquí se guarda fuera de la vista durante {{fact recording.watchKeepDays}} días por si el reloj aún tiene algo que decir. Cada pulsación encuentra la serie para la que se hizo, aunque mientras tanto hayas añadido o quitado series aquí. Si cambias las repeticiones o el peso de la misma serie en ambos, gana el cambio más reciente.

La cabecera tiene el reloj y las series hechas. Con una frecuencia cardíaca entrante, también muestra la última lectura junto a un trazo de los últimos minutos.

{{gallery strength-live-header heart-rate}}

Toca la marca del reloj para abrir **{{label strength.watch.sheet.title}}**. Nombra el reloj, dice hace cuánto Veloq supo de él por última vez y si el plan está en el reloj o aún en camino. Cuando algo va mal, un botón ofrece la solución, como enviar el plan otra vez. Una fila al pie abre la página del reloj Garmin.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pausa el levantamiento en el reloj y el teléfono lo sigue. La pantalla da paso a **{{label strength.recorder.pausedOnWatch}}**, con cuánto llevaba el levantamiento al pausar y tus series tal como estaban. **{{label strength.recorder.resumePaused}}** devuelve el levantamiento al teléfono. **{{label strength.recorder.finishPaused}}** pasa al resumen, que termina el levantamiento en la pausa. Si luego el reloj se queda en silencio, Veloq ofrece terminar el levantamiento a la hora en que se pausó.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

¿Planificaste una sesión de fuerza para hoy, o para cualquier día de esta semana? Sin un levantamiento en marcha, encabeza la lista de inicio del reloj, justo después del levantamiento vacío, marcada Today o Any day. Empiézala ahí y el levantamiento corre con las series de la propia entrada, y luego responde a la entrada cuando lo terminas. Descarta el levantamiento y la entrada sigue abierta. Una entrada que solo son palabras no tiene series, así que no aparece. Una que respondiste o borraste desde que salió la lista no inicia nada, y el reloj recibe la lista otra vez.

¿Iniciaste el siguiente entrenamiento en el reloj mientras el anterior estaba en su resumen? No pasa nada. Veloq guarda el entrenamiento detenido con su nombre habitual, con cada serie que marcaste, y el nuevo sigue. Un entrenamiento detenido sin ninguna serie marcada se aparta en vez de guardarse.

Todo lo del vínculo vive en una página: **{{label remoteLink.title}}**, y luego **{{label garminWatch.title}}** bajo **{{label remoteLink.groupWatches}}**. La tarjeta superior nombra el reloj, dice cómo está el vínculo (conectado, plan en camino, plan en el reloj, fuera de alcance) y ofrece el siguiente paso cuando hace falta, como **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** lista lo que guarda el reloj y lo que se envió pero aún no se confirmó. **{{label garminWatch.syncNow}}** envía las secciones que le faltan al reloj y le pregunta qué guarda. **{{label garminWatch.helpTitle}}** pliega los pasos de instalación, el estado de instalación de la pantalla de levantamiento, un botón de prueba y la actividad reciente del vínculo.

La pantalla de Veloq se añade en el reloj, una vez por cada deporte. Los pasos están en [El reloj Garmin](../garmin-watch/).

Para seguir escuchando al reloj con el teléfono bloqueado, Android necesita que Veloq tenga acceso a dispositivos cercanos. Si dices que no, el reloj sigue el entrenamiento mientras Veloq esté en pantalla.

El descanso está desactivado hasta que lo actives. Elige uno por defecto en **{{label recording.settings}}**, o fíjalo para un solo ejercicio. Cuando termina un descanso recibes una notificación con la serie siguiente, en Android y en iPhone, así que puedes dejar la pantalla. En Android una notificación puede llegar tarde, porque Veloq no pide alarmas exactas.

¿Olvidaste guardar? Veloq lo cubre. Un entrenamiento que detuviste se guarda solo {{fact recording.forgottenHours}} horas después, o en cuanto llega la copia propia de tu reloj. Uno que se quedó en marcha sin nada marcado durante {{fact recording.forgottenHours}} horas se detiene en lo último que hiciste y se guarda solo {{fact recording.assumedSaveHours}} horas después. Nada se guarda solo mientras su resumen está en pantalla, un nombre que escribiste ahí es el que recibe, la entrada del plan que elegiste ahí es a la que responde, y con la app cerrada todo ocurre la próxima vez que la abras. Cada cambio se guarda al instante, así que cerrar la app no pierde nada.

## Barras y discos

En **{{label recording.settings}}**, la pantalla **{{label strength.equipment.title}}** es donde listas las barras, los discos y las mancuernas y pesas rusas de peso fijo que tienes.

{{walk recording-equipment}}

Con todo listado, la vista de enfoque muestra qué discos van a cada lado. Usa los menos discos posibles y luego los más pesados primero. Si no puede armar un peso, te da el más cercano por debajo y por encima. A un levantamiento con barra se le ofrece la barra olímpica antes que una barra EZ. **{{label strength.equipment.share}}** y **{{label strength.equipment.import}}** pasan la configuración de un teléfono a otro.

## Grabar con un reloj

Un levantamiento se puede grabar en este teléfono y en un reloj al mismo tiempo. La grabación del teléfono es la sesión que hiciste aquí, con sus series, repeticiones y descansos. La grabación del reloj es el archivo propio del reloj, con las lecturas que tomó, y llega a Veloq desde la fuente conectada por la que venga.

Cuando las dos corren a la vez durante al menos la mitad de la más corta, Veloq las junta en un solo entrenamiento, como describe [qué cifra gana](../../sources/advanced/which-figure-wins/). Cuando no es así, vincúlalas tú. Abre el levantamiento en este teléfono, elige **{{label strength.pairWithWatch}}** y escoge la grabación de ese día. Las series del teléfono reemplazan entonces a las del reloj en ese único entrenamiento, y el archivo del teléfono se guarda junto al del reloj.

**{{label strength.unpair}}**, en la lista **{{label activity.places.title}}** del levantamiento, devuelve ambos como estaban: el levantamiento del teléfono se guarda de nuevo desde su propio archivo y las series del reloj vuelven.

Un par hecho a mano sigue vinculado en las sincronizaciones posteriores, y una separación sigue separada. Veloq no vuelve a vincular por su cuenta una grabación que separaste.

Un levantamiento que siguió tu reloj espera a que la copia del reloj llegue por intervals.icu antes de enviar el archivo del teléfono. Si la copia llega, no se envía nada más del levantamiento del teléfono. Si pasa un día sin ella, Veloq mira ese día en intervals.icu una vez. Un levantamiento de la misma sesión que ya esté allí se conserva y no se envía nada. Si no, el levantamiento del teléfono se envía bajo el entrenamiento vinculado, y también cada uno posterior hasta que llegue otra copia del reloj. Mientras espera, la lista **{{label activity.places.title}}** del levantamiento dice «Esperando la copia de tu reloj». **Subir ahora** se salta la espera. Un levantamiento que ningún reloj siguió se envía enseguida.

Un reloj puede tener una serie que tu teléfono nunca oyó, como una hecha tras la última pulsación. Cuando su archivo tiene series terminadas después de todas las que tiene el teléfono, la página del levantamiento pregunta una vez: **{{label strength.watchQuestion.keep}}** o **{{label strength.watchQuestion.add}}**. Añadir pone cada serie con su hora y las repeticiones en blanco, para que las completes. Tu respuesta se guarda para ese archivo, así que Veloq no vuelve a preguntar, ni siquiera tras desvincular y vincular.

## Terminar

Al terminar se muestran la duración, las series, el volumen total y la frecuencia cardíaca media si la hay. Ponle un nombre a la sesión.

¿Aún no quieres volver al entrenamiento detenido? **{{label strength.recorder.startAnother}}** en el resumen te lleva a la pantalla de inicio, y empezar desde ahí guarda primero el detenido. Una vez que otro entrenamiento está en marcha, volver al anterior se rechaza, con una línea que dice por qué.

Un entrenamiento que terminó sin ninguna serie marcada no se guarda. Durante un día espera en la pantalla de inicio como una línea con la hora en que empezó, donde **{{label strength.recorder.untickedLog}}** abre el formulario con su duración ya rellena y **{{label strength.recorder.untickedDiscard}}** lo quita. Después desaparece. Uno con frecuencia cardíaca o un calentamiento marcado se queda en tus grabaciones y nunca se quita sin que lo pidas.

Las series de calentamiento quedan fuera del archivo guardado y del resumen. Si dejas **Strength summary** activado en los ajustes de grabación, se escribe una línea por ejercicio en la descripción de la actividad en intervals.icu, y luego tus propias notas.

Las sesiones se suben con las mismas reglas que cualquier grabación. Mira [tu primera actividad](../your-first-activity/). Para el resto, los números de discos y límites, mira [descanso y discos](../advanced/rest-and-plates/).
