---
title: Entrenamientos de fuerza
description: Grabar una sesión de pesas serie por serie, descansar entre series, configurar tus barras y discos, y llevar entrenamientos adentro y afuera.
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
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
---

Una sesión de fuerza se graba serie por serie, no como un reloj y un mapa. Veloq guarda el peso, las repeticiones y el descanso de cada serie, y la frecuencia cardíaca si tienes un sensor vinculado.

## Empezar

Abre **{{label recording.startActivity}}**, elige Weight Training y empiézalo. La pantalla de inicio ofrece:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, cuando tu calendario tiene un entrenamiento de fuerza para hoy.
- **{{label strength.recorder.logPast}}**, un formulario para una sesión que no grabaste en vivo.
- **{{label strength.recorder.import}}**, para un archivo de entrenamiento.
- Una lista de tus entrenamientos recientes, para repetirlos. Dos sesiones con los mismos ejercicios cuentan como una sola entrada.
- **{{label strength.recorder.savedWorkouts}}** y **{{label strength.recorder.removedWorkouts}}**, que puedes restaurar. Un entrenamiento guardado se puede iniciar y compartir desde el teléfono. Renombrarlo o borrarlo se hace en el navegador vinculado, no en el teléfono.

{{gallery strength-start history}}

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

En Android, un reloj Garmin con el campo de datos de Veloq sigue el entrenamiento contigo. Recibe el plan cuando empieza el entrenamiento y después de cada cambio que haces en el teléfono, y una pulsación de vuelta en el reloj marca también la serie aquí. Una pequeña marca de reloj en el encabezado dice si el reloj está conectado, si sigue esperando el plan o si ya no responde. **{{label strength.watch.undo}}** deshace la última pulsación del reloj y devuelve el reloj atrás con ella. Sin reloj, nada cambia. Una serie que el reloj envía tarde cuenta igual: llega al entrenamiento incluso después de que lo detuviste o terminaste en el teléfono, y un entrenamiento que descartas aquí se guarda fuera de la vista durante {{fact recording.watchKeepDays}} días por si el reloj aún tiene algo que decir.

Para seguir escuchando al reloj con el teléfono bloqueado, Android necesita que Veloq tenga acceso a dispositivos cercanos. Si dices que no, el reloj sigue el entrenamiento mientras Veloq esté en pantalla.

El descanso está desactivado hasta que lo actives. Elige uno por defecto en **{{label recording.settings}}**, o fíjalo para un solo ejercicio. Cuando termina un descanso recibes una notificación con la serie siguiente, en Android y en iPhone, así que puedes dejar la pantalla. En Android una notificación puede llegar tarde, porque Veloq no pide alarmas exactas.

Si te olvidas de terminar, Veloq te pregunta tras {{fact recording.forgottenHours}} horas sin nada marcado si quieres terminar el entrenamiento a la hora de lo último que hiciste. Cada cambio se guarda al instante, así que cerrar la app no pierde nada.

## Barras y discos

En **{{label recording.settings}}**, la pantalla **{{label strength.equipment.title}}** es donde listas las barras, los discos y las mancuernas y pesas rusas de peso fijo que tienes.

{{walk recording-equipment}}

Con todo listado, la vista de enfoque muestra qué discos van a cada lado. Usa los menos discos posibles y luego los más pesados primero. Si no puede armar un peso, te da el más cercano por debajo y por encima. A un levantamiento con barra se le ofrece la barra olímpica antes que una barra EZ. **{{label strength.equipment.share}}** y **{{label strength.equipment.import}}** pasan la configuración de un teléfono a otro.

## Grabar con un reloj

Un levantamiento se puede grabar en este teléfono y en un reloj al mismo tiempo. La grabación del teléfono es la sesión que hiciste aquí, con sus series, repeticiones y descansos. La grabación del reloj es el archivo propio del reloj, con las lecturas que tomó, y llega a Veloq desde la fuente conectada por la que venga.

Cuando las dos corren a la vez durante al menos la mitad de la más corta, Veloq las junta en un solo entrenamiento, como describe [qué cifra gana](../../sources/advanced/which-figure-wins/). Cuando no es así, vincúlalas tú. Abre el levantamiento en este teléfono, elige **{{label strength.pairWithWatch}}** y escoge la grabación de ese día. Las series del teléfono reemplazan entonces a las del reloj en ese único entrenamiento, y el archivo del teléfono se guarda junto al del reloj.

**{{label strength.unpair}}**, en la lista **{{label activity.places.title}}** del levantamiento, devuelve ambos como estaban: el levantamiento del teléfono se guarda de nuevo desde su propio archivo y las series del reloj vuelven.

Un par hecho a mano sigue vinculado en las sincronizaciones posteriores, y una separación sigue separada. Veloq no vuelve a vincular por su cuenta una grabación que separaste.

El levantamiento del teléfono se envía a intervals.icu como cualquier grabación. Si intervals.icu ya tiene la copia del reloj, no se envía nada más del levantamiento del teléfono. Si no, el levantamiento se envía bajo el entrenamiento vinculado.

## Terminar

Al terminar se muestran la duración, las series, el volumen total y la frecuencia cardíaca media si la hay. Ponle un nombre a la sesión.

Las series de calentamiento quedan fuera del archivo guardado y del resumen. Si dejas **Strength summary** activado en los ajustes de grabación, se escribe una línea por ejercicio en la descripción de la actividad en intervals.icu, y luego tus propias notas.

Las sesiones se suben con las mismas reglas que cualquier grabación. Mira [tu primera actividad](../your-first-activity/). Para el resto, los números de discos y límites, mira [descanso y discos](../advanced/rest-and-plates/).
