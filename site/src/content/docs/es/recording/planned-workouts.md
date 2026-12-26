---
title: Entrenamientos planificados y rutas
description: Empezar un entrenamiento desde tu calendario de intervals.icu, cómo se ejecutan los pasos y seguir una ruta guardada mientras grabas.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Si planificas tu entrenamiento en intervals.icu, Veloq puede iniciar el plan por ti. Una biblioteca sin calendario (solo archivos, Garmin o una biblioteca de salud) no tiene entrenamientos planificados que ofrecer, pero tu propio plan sigue funcionando. Cómo escribirlo está en [planificar tu entrenamiento](../../fitness/planning/).

## Empezar desde un plan

Abre **{{label recording.startActivity}}**. Ahí aparecen los entrenamientos planificados de hoy. Toca **{{label recording.startWithPlan}}** junto a uno y el plan queda adjunto. La grabación empieza en el deporte propio del entrenamiento, salvo que hayas elegido en esa pantalla otro deporte de la misma familia, ciclismo o carrera. Así, **{{label activityTypes.VirtualRide}}** sobre una salida planificada mantiene el plan bajo techo, y **{{label activityTypes.Treadmill}}** sobre una carrera planificada hace lo mismo. Cualquier otra elección, o ninguna, deja el deporte del entrenamiento como está, y un deporte que solo es el predeterminado nunca cambia un plan.

{{walk feed-record}}

Veloq copia el plan cuando empiezas. Si cambias el entrenamiento en intervals.icu a mitad de camino, la grabación conserva la copia con la que empezó. La actividad terminada se empareja con el evento del calendario cuando se sube.

## Empezar desde una línea de tu plan semanal

Una línea nueva de carrera, bici o natación puede tomar pasos de **{{label weekPlan.buildSteps}}** antes de guardarse. Si cambias los pasos de un entrenamiento guardado, Veloq lista las entradas próximas que tienen una copia, cada una con su interruptor. Activa las que deban recibir el cambio y pulsa aplicar. Un solo Deshacer las devuelve como estaban. No aparecen las copias que has editado desde entonces ni los días que ya pasaron.

Las sesiones y carreras de tu propio plan semanal para hoy, y las que no tienen día, aparecen bajo los entrenamientos del calendario con el mismo **{{label recording.startWithPlan}}**. Una nota, un tiempo fuera o un objetivo es algo para leer, no para empezar, así que nunca se ofrece. Una línea que contiene un entrenamiento de fuerza empieza desde su propia copia, tomada cuando pusiste el entrenamiento en la línea, así que cambiar o borrar después el entrenamiento guardado nunca toca una línea ya planificada. Una sesión copiada empieza desde sus series, y cualquier otra línea inicia una grabación simple de su deporte, o del deporte que elegiste de la misma familia, como arriba. Al guardar, la actividad queda unida a la línea, y una línea desde la que ya grabaste no se vuelve a ofrecer. Descartar la grabación deja la línea como estaba. La línea se queda en Veloq a menos que actives **{{label planExchange.switch}}** en la página **{{label planReminder.pageTitle}}**. Con él activado, la línea se envía con su día, deporte, palabras, tiempo, distancia, pasos y nota, y también puede ir el emparejamiento. Con él desactivado, solo el número de un entrenamiento del calendario va con la subida, como antes. Consulta [intercambiar planes](../../sources/exchanging-plans/).

## Elegir la entrada a la que responde una grabación

El resumen de una grabación tiene una fila **{{label recording.plan.row}}** cuando la grabación vino de una entrada, o esta semana tiene una abierta. Muestra la entrada, o **{{label recording.plan.choose}}**. Tócala para elegir otra entrada abierta de la semana, propia o del calendario, o **{{label recording.plan.none}}**. Nunca pregunta y nunca retiene Guardar. La elección se guarda en Veloq al instante, sin red, así que la entrada figura como hecha enseguida. El número del entrenamiento del calendario va a intervals.icu con la subida solo cuando la entrada a la que responde es el entrenamiento desde el que empezaste. Cualquier otra elección, o ninguna, no envía ningún número. Ninguna tras empezar desde una entrada deja la actividad en ningún plan, así que el emparejamiento propio del calendario no la devuelve.

### Pasos en una línea

Cuando las palabras de una línea se leen como pasos para su deporte, por ejemplo `4x8min hard, 2min easy`, la hoja lista los pasos con sus tiempos y distancias bajo el texto, junto a **Follow these steps**. El interruptor está apagado en una línea nueva. Con él encendido, una grabación iniciada desde la línea ejecuta esos pasos como los de un entrenamiento del calendario. Una línea cuyas palabras no se leen como pasos, un entrenamiento de fuerza guardado y un deporte sin lectura se quedan como texto, y no muestran ni la lista ni el interruptor. Cambiar las palabras para que se lean distinto vuelve a apagar el interruptor.

Un objetivo en las palabras se convierte en el objetivo del paso. Así, `4x8min @ 95-100%, 2min easy` en un entrenamiento de ciclismo sigue cuatro pasos de 8 minutos al 95 a 100 % del FTP, y la grabación muestra la barra de pasos. Veloq lee `% FTP`, vatios, una zona de potencia, `% LTHR`, `% max HR`, bpm, una zona de frecuencia cardíaca y un ritmo como `4:30/km`. Un porcentaje o zona sin medida nombrada es potencia, y solo en un entrenamiento de ciclismo. Un porcentaje se convierte en vatios o bpm con el umbral guardado para el deporte. Sin ninguno guardado, el porcentaje queda solo. Unas palabras que nombran dos objetivos, o uno que Veloq no puede ubicar, se quedan como palabras. <!-- figure: an example of a line's words, not a stored figure -->

## Dar una actividad a una entrada después

Abre el día de la entrada desde la pantalla Plan. Una sesión o carrera de hoy o de un día anterior sin actividad muestra **{{label weekPlan.chooseActivity}}**. Tócalo y elige de la lista. Primero van las actividades del día de la propia entrada, luego los días más cercanos, y las flechas avanzan la lista una semana. No se elige nada por ti. Un toque en una fila da la actividad a la entrada y cierra la lista.

Una actividad que ya está en otra entrada lo dice en su fila, y tomarla la mueve: el aviso nombra la entrada de la que vino. Cuando una entrada tiene actividad, su menú ofrece **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** y **{{label weekPlan.removeActivity}}**, cada uno un cambio con un Deshacer. Quitar una actividad que emparejó intervals.icu la deja en ningún plan, así que la siguiente sincronización no la devuelve. Un emparejamiento hecho por intervals.icu dice **{{label weekPlan.pairedOnSource}}**. Funciona igual en tus propias entradas y en los entrenamientos y carreras recibidos del calendario, y no se envía nada a intervals.icu. Una actividad de otro día se queda en su propio día. Solo la entrada la muestra como hecha.

## Elegir la entrada desde la actividad

Una actividad que responde a una entrada del plan muestra una fila **{{label weekPlan.planRow}}** bajo sus etiquetas, con el nombre y el día de la entrada. Tócala para abrir ese día. Sin entrada, la página no dibuja nada y no sugiere nada.

El menú de la actividad tiene **{{label weekPlan.addToPlan}}**, o **{{label weekPlan.changePlanEntry}}** cuando tiene una entrada. La lista muestra las entradas de la semana con el día de la propia actividad primero, y las flechas avanzan la semana. Una entrada que ya tiene una actividad lo dice, y esta se añade a su lado. Al pie, **{{label weekPlan.newFromActivity}}** toma el día, el deporte y el nombre de la actividad y deja en blanco el tiempo y la distancia planificados. **{{label weekPlan.notInPlan}}** solo aparece cuando la actividad tiene una entrada. Cada elección es un cambio con un Deshacer.

## Cómo se ejecutan los pasos

- Un paso con tiempo cuenta hacia atrás en el reloj en movimiento, así que una pausa no lo consume.
- Un paso por distancia termina cuando la has recorrido.
- Un paso sin ninguno de los dos espera hasta que toques **{{label recording.workoutNext}}**. La guía dice **{{label recording.workoutPressNext}}** junto al paso, y no muestra cuenta atrás.
- Una rampa muestra el objetivo que has alcanzado, así que a mitad de una rampa de 100 a 200 W la guía dice 150 W.
- Un objetivo se muestra como lo escribió el plan, y para potencia y frecuencia cardíaca la cifra real de tu umbral aparece al lado, por ejemplo `75% FTP (180 W)`. Un objetivo de ritmo se queda como está escrito.

Al guardar, Veloq conserva con la actividad cuándo empezó y terminó cada paso, y su pestaña de gráficos los muestra bajo **{{label activityDetail.planSteps.title}}**. Consulta [dentro de una actividad](../../activities-and-the-map/inside-an-activity/). Un recorte en el resumen mueve los pasos con él, como mueve las vueltas, y un paso recortado por completo desaparece. Un paso al que nunca llegaste se queda en la lista como **{{label activityDetail.planSteps.notReached}}**. Un plan muy largo conserva sus pasos sin sus palabras, y uno demasiado largo incluso así no conserva ninguno. La actividad se guarda de todos modos.

Un cambio de paso se muestra en la pantalla de grabación. La pantalla de bloqueo muestra el paso actual, su objetivo y el tiempo o la distancia que faltan, como `Step 3 of 8 · 250–270 W · 2:40 left`: en Android en la notificación, en un iPhone en la Live Activity. Un paso fijado ni por tiempo ni por distancia dice que te espera. Un cambio de paso no se dice en voz alta. Cada paso que termina cierra una vuelta en su propio límite, así que las vueltas coinciden con el plan. Tu teléfono vibra una vez en cada cambio solo cuando activas Vibrate at each step en la página Training plan, que está desactivado hasta que lo hagas.

## Compartir los pasos como archivo de entrenamiento

Abre una línea guardada de tu plan semanal que se lee como pasos, y **{{label weekPlan.shareFit}}** los envía como un archivo de entrenamiento FIT, que puede abrir una app o un dispositivo que lea archivos de entrenamiento. Los porcentajes de un umbral se convierten en vatios o pulsaciones por minuto con tus umbrales guardados. Un objetivo que el archivo no puede contener se omite, y la hoja dice qué paso perdió qué sobre el botón: una rampa se conserva como su rango, un rango de zonas como su primera zona, un porcentaje sin umbral guardado se descarta y las notas más allá del campo se cortan. Edita la línea y guárdala antes de compartir, pues el archivo se hace con la línea guardada.

## Una sesión de fuerza planificada

Un entrenamiento de fuerza planificado se lee línea por línea. Una línea como `Squat 3x10 40 kg rest 90s` se convierte en un ejercicio con tres series de diez, cuarenta kilos y un descanso de noventa segundos. Un rango como `3x8-12` planifica el número menor. Una línea que Veloq no puede leer se guarda como nota, así que no se pierde nada. [Entrenamientos de fuerza](../strength-workouts/) explica cómo se graba la sesión.

El resumen de una sesión de fuerza tiene la misma fila **{{label recording.plan.row}}**, bajo su nombre. La elección se guarda con la sesión, así que una sesión que se guarda sola, tras un nuevo inicio o una larga espera, responde a la entrada que elegiste ahí.

## Seguir una ruta guardada

En la pantalla de grabación, toca una línea de ruta en el mapa o elige **{{label recording.routeOverlay.title}}**. Veloq te ofrece tus propias rutas guardadas para ese deporte que empiezan cerca de ti, y luego **{{label recording.routeOverlay.allRoutes}}**. No se sigue nada hasta que elijas una, y una sección no se puede seguir.

Mientras sigues una ruta, la pantalla muestra la distancia que falta. El próximo giro se muestra con antelación, y salirte de la ruta se muestra en el momento, con una vibración en Android. Los avisos de giro se quedan en pantalla. [Seguir una ruta](../../routes-and-sections/following-a-route/) tiene las reglas para encender, apagar y volver.
