---
title: Entrenamientos planificados y rutas
description: Empezar un entrenamiento desde tu calendario de intervals.icu, cómo se ejecutan los pasos y seguir una ruta guardada mientras grabas.
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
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
    proof: src/app/sheets/plan-line.tsx
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Si planificas tu entrenamiento en intervals.icu, Veloq puede iniciar el plan por ti. Una biblioteca sin calendario (solo archivos, Garmin o una biblioteca de salud) no tiene entrenamientos planificados que ofrecer.

## Empezar desde un plan

Abre **{{label recording.startActivity}}**. Ahí aparecen los entrenamientos planificados de hoy. Toca **{{label recording.startWithPlan}}** junto a uno y el plan queda adjunto. La grabación empieza en el deporte propio del entrenamiento, salvo que hayas elegido en esa pantalla otro deporte de la misma familia, ciclismo o carrera. Así, **{{label activityTypes.VirtualRide}}** sobre una salida planificada mantiene el plan bajo techo, y **{{label activityTypes.Treadmill}}** sobre una carrera planificada hace lo mismo. Cualquier otra elección, o ninguna, deja el deporte del entrenamiento como está, y un deporte que solo es el predeterminado nunca cambia un plan.

{{walk feed-record}}

Veloq copia el plan cuando empiezas. Si cambias el entrenamiento en intervals.icu a mitad de camino, la grabación conserva la copia con la que empezó. La actividad terminada se empareja con el evento del calendario cuando se sube.

## Empezar desde una línea de tu plan semanal

Las sesiones y carreras de tu propio plan semanal para hoy, y las que no tienen día, aparecen bajo los entrenamientos del calendario con el mismo **{{label recording.startWithPlan}}**. Una nota, un tiempo fuera o un objetivo es algo para leer, no para empezar, así que nunca se ofrece. Un entrenamiento de fuerza guardado o una sesión copiada empieza desde sus series, y cualquier otra línea inicia una grabación simple de su deporte, o del deporte que elegiste de la misma familia, como arriba. Al guardar, la actividad queda unida a la línea, y una línea desde la que ya grabaste no se vuelve a ofrecer. Descartar la grabación deja la línea como estaba. La línea nunca se envía a intervals.icu: solo un entrenamiento del calendario se empareja con la subida.

### Pasos en una línea

Cuando las palabras de una línea se leen como pasos para su deporte, por ejemplo `4x8min hard, 2min easy`, la hoja lista los pasos con sus tiempos y distancias bajo el texto, junto a **Follow these steps**. El interruptor está apagado en una línea nueva. Con él encendido, una grabación iniciada desde la línea ejecuta esos pasos como los de un entrenamiento del calendario. Una línea cuyas palabras no se leen como pasos, un entrenamiento de fuerza guardado y un deporte sin lectura se quedan como texto, y no muestran ni la lista ni el interruptor. Cambiar las palabras para que se lean distinto vuelve a apagar el interruptor.

## Cómo se ejecutan los pasos

- Un paso con tiempo cuenta hacia atrás en el reloj en movimiento, así que una pausa no lo consume.
- Un paso por distancia termina cuando la has recorrido.
- Un paso sin ninguno de los dos espera hasta que toques **Next step**.
- Un objetivo se muestra como lo escribió el plan, y para potencia y frecuencia cardíaca la cifra real de tu umbral aparece al lado, por ejemplo `75% FTP (180 W)`. Un objetivo de ritmo se queda como está escrito.

Un cambio de paso se muestra en la pantalla de grabación. No se dice en voz alta, no vibra ni se muestra en la pantalla de bloqueo, y no cierra una vuelta.

## Una sesión de fuerza planificada

Un entrenamiento de fuerza planificado se lee línea por línea. Una línea como `Squat 3x10 40 kg rest 90s` se convierte en un ejercicio con tres series de diez, cuarenta kilos y un descanso de noventa segundos. Un rango como `3x8-12` planifica el número menor. Una línea que Veloq no puede leer se guarda como nota, así que no se pierde nada. [Entrenamientos de fuerza](../strength-workouts/) explica cómo se graba la sesión.

## Seguir una ruta guardada

En la pantalla de grabación, toca una línea de ruta en el mapa o elige **{{label recording.routeOverlay.title}}**. Veloq te ofrece tus propias rutas guardadas para ese deporte que empiezan cerca de ti, y luego **{{label recording.routeOverlay.allRoutes}}**. No se sigue nada hasta que elijas una, y una sección no se puede seguir.

Mientras sigues una ruta, la pantalla muestra la distancia que falta. El próximo giro se muestra con antelación, y salirte de la ruta se muestra en el momento, con una vibración en Android. Los avisos de giro se quedan en pantalla. [Seguir una ruta](../../routes-and-sections/following-a-route/) tiene las reglas para encender, apagar y volver.
