---
title: Notificaciones
description: Los mensajes que Veloq puede enviar, cómo activarlos y cuáles no necesitan nada de un servidor.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq publica unos pocos tipos de notificación. La mayoría se pueden dejar apagadas, y varias no necesitan nada de nosotros.

## Activar las notificaciones de actividad

Abre **{{label navigation.settings}}**, luego **{{label notifications.settings.title}}** en **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Elige **{{label notifications.settings.enable}}**. Con una fuente que envía avisos push, primero sale el aviso de privacidad y después el móvil pide su propio permiso. Otros seis interruptores, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** y **{{label notifications.settings.strengthSession}}**, deciden qué hallazgos merecen un mensaje. Un tipo que está apagado vuelve a la entrada de actividad normal.

Más rápido y más lento de lo habitual comparan la actividad con los tres esfuerzos anteriores en la misma ruta o sección, en el mismo sentido. Un esfuerzo con más de {{fact routes.trendReachDays}} días de antigüedad respecto a la actividad no cuenta, así que una actividad tras una pausa larga, con menos de tres esfuerzos que comparar, no envía ese mensaje.

Las notificaciones necesitan un inicio de sesión en intervals.icu hecho con OAuth, o una conexión de Garmin. Una clave de API personal, una biblioteca solo con archivos y la demo no las tienen, y la pantalla te dice cuál es tu caso.

## Las que no necesitan interruptor

Solo necesitan el permiso del propio móvil y no interviene ningún servidor:

- **Grabación en curso.** La notificación de Android, o la Live Activity del iPhone, mientras grabas. Púlsala para volver a la grabación. En Android, una actividad tiene Pausa, Vuelta y Terminar, y un entrenamiento de fuerza tiene Terminar, que lo detiene y abre la revisión.
- **Grabación interrumpida.** Si Android cierra Veloq durante una actividad, una notificación te ofrece reanudarla.
- **Descanso terminado.** En un entrenamiento de fuerza, cuando termina un descanso, con la serie siguiente.
- **Planificado hoy.** El recordatorio diario del plan, desactivado hasta que lo actives en **{{label planReminder.switch}}** en la página **{{label planReminder.pageTitle}}**. Nombra las sesiones y carreras planificadas para el día y no dice nada en un día vacío. El teléfono guarda los avisos de los próximos 14 días, así que si no abres Veloq durante 14 días se detienen hasta que lo hagas. Llega bajo **{{label planReminder.channelName}}**. Más en [planificar tu entrenamiento](../../fitness/planning/).

## Qué se envía para crear una

Para una notificación de actividad, el token push del móvil, tu id de deportista y una clave que generó el móvil se guardan en nuestro servidor por un tiempo limitado, y el aviso push lleva el tipo de evento y los ids sellados con esa clave, nunca la frase. Las empresas que lo entregan ven que se envió uno, no para quién es ni de qué actividad. La frase se construye en el móvil a partir de tu propia biblioteca. [Notificaciones y lo que envían](../advanced/notification-payloads/) es la explicación completa.
