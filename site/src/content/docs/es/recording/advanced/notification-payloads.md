---
title: Notificaciones y qué envían
description: Qué notificaciones puede publicar Veloq, qué bibliotecas pueden tenerlas, cómo se elige la frase de una notificación y qué sale del teléfono para crear una.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Una notificación de Veloq se construye en el teléfono, a partir de tu propia biblioteca, y el servidor que la entrega nunca ve lo que dice. Esta página lista los tipos, quién puede tenerlas, cómo se elige una frase y qué viaja.

## Los tipos

| Tipo                             | Cuándo                            | Necesita el interruptor de Veloq | Servidor implicado                             |
| -------------------------------- | --------------------------------- | ------------------------------- | ---------------------------------------------- |
| Actividad nueva                  | Llega una actividad               | Sí                              | Con OAuth de intervals.icu, sí. Con Garmin, no |
| Grabación en curso               | Estás grabando                    | Solo el permiso del teléfono    | No                                             |
| Grabación interrumpida           | Android cerró la app a mitad de la salida | Solo el permiso del teléfono | No                                        |
| Fin del descanso                 | Termina un descanso en un entrenamiento de fuerza | Solo el permiso del teléfono | No                              |
| Un navegador vinculado pide conectarse | Un navegador vinculado despierta al teléfono | Su propio flujo | Sí, con un id opaco                        |

## Qué bibliotecas pueden tener notificaciones de actividad

- **intervals.icu por OAuth.** El servidor avisa al teléfono, así que se le puede avisar con Veloq cerrado.
- **Conexión con Garmin.** Solo local: ningún token sale del teléfono. El teléfono anuncia una actividad cuando la descarga él mismo, lo que hace mientras la app está abierta. No consulta mientras está cerrada. Una actividad cuenta solo si empezó en las últimas {{fact recording.pulledRideHours}} horas, porque la primera descarga llega meses atrás y esas actividades son historia, no noticia.
- **intervals.icu por clave de API personal.** Ninguna. La app dice: "{{label notifications.settings.requiresOAuth}}"
- **Solo archivos.** Ninguna. "{{label notifications.settings.requiresRideSource}}"
- **Apple Health, Health Connect.** Ninguna por sí solas. Junto a una fuente que puede notificar, un entrenamiento de salud de las últimas {{fact recording.pulledRideHours}} horas también se anuncia, cuando un arranque o una vuelta a la app lo lee.
- **Demostración.** Ninguna.

## Activarlas

Abre **{{label navigation.settings}}**, luego **{{label notifications.settings.title}}** y elige **{{label notifications.settings.enable}}**. Con una fuente que envía notificaciones push, primero viene el aviso de privacidad y lo aceptas con **{{label notifications.privacy.accept}}**, y luego el teléfono pide su propio permiso. Otros cinco interruptores, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** y **{{label notifications.settings.strengthSession}}**, vienen activados.

## Cómo se elige la frase

Veloq recorre esta lista para la actividad y usa la primera línea que se cumple. Una palabra entre llaves dobles representa un nombre o una hora que Veloq rellena.

1. Un récord en una ruta con nombre: "{{label notifications.activityBody.routePr}}", con cuánto más rápido cuando se sabe.
2. Un récord en una sección: "{{label notifications.activityBody.sectionPr}}".
3. Récords en varias secciones: "{{label notifications.activityBody.sectionPrMany}}".
4. Un récord en una ruta sin nombre: "{{label notifications.activityBody.routePrUnnamed}}".
5. Un hito de fitness.
6. Más rápido que de costumbre en una ruta con nombre: "{{label notifications.activityBody.fasterOnRoute}}".
7. Más rápido que de costumbre en algunas de sus secciones: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Más lento que de costumbre en una ruta con nombre, y luego en una sección con nombre: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. Una sección que encontró la actividad: "{{label notifications.activityBody.newSection}}".
10. Si no, el simple "{{label notifications.activityRecorded.title}}" sobre el nombre de la actividad.

Las líneas 1 a 4 necesitan **{{label notifications.settings.sectionPr}}** activado, la línea 6 y el recuento de más rápidas de la línea 7 necesitan **{{label notifications.settings.fasterThanUsual}}** activado, la línea 8 y el recuento de más lentas de la línea 7 necesitan **{{label notifications.settings.slowerThanUsual}}** activado, y la línea 9 necesita **{{label notifications.settings.newSection}}** activado, y una línea cuyo interruptor está desactivado se salta y se pasa a la siguiente. La línea de músculos de una sesión de fuerza necesita **{{label notifications.settings.strengthSession}}** activado. Lo habitual en una ruta o una sección es la mediana de los tres esfuerzos justo anteriores a la actividad en su sentido, sin contar ninguno más de {{fact routes.trendReachDays}} días más antiguo que la actividad, y el tiempo de la propia actividad se compara con ella. Con menos de tres esfuerzos así no hay nada habitual, ni línea sobre ello: un cambio dentro del {{fact recording.notificationUsualDeadbandPercent}} % de lo habitual, o de menos de un segundo, no afirma nada. La línea 7 necesita al menos una sección más rápida entre dos o más, así que nunca se escribe "0 of 7". Cuando hay sitio, el mismo recuento sigue a cualquier otra línea, como en "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". Una sección cuenta como encontrada por la actividad cuando el motor la cortó dentro de los {{fact recording.newSectionMinutes}} minutos posteriores a la llegada de la actividad, y cualquier otra actividad sobre ella había llegado al menos tanto antes. Los títulos son **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** y **{{label notifications.activityRecorded.title}}**. El cuerpo se corta a {{fact recording.notificationBodyMax}} caracteres, porque es más o menos lo que muestra una pantalla de bloqueo de Android antes de plegar la línea, y el nombre de una ruta o sección dentro de él a {{fact recording.notificationPlaceMax}}, o menos cuando el cuerpo se pasaría. Con el emparejamiento de rutas desactivado no hay líneas de ruta ni de sección.

Una sesión de fuerza dice **{{label notifications.activityBody.strengthMuscles}}** digan lo que digan los dos interruptores.

### Hitos

- **El FTP** cuenta cuando ha subido al menos {{fact recording.notificationFtpWatts}} W (el valor por defecto, que se puede cambiar) en los últimos treinta días. Se dice una vez, en la primera actividad del día en que la subida se cumple por primera vez, así que la segunda actividad de un día no lo repite.
- **El ritmo de carrera y de natación** cuentan el día cuya lectura mejoró la tendencia, pasada la banda muerta de la tabla de tendencias. De nuevo, solo la primera carrera o natación del día puede llevarlo.

### Un aviso por actividad

Cada actividad avisa una vez. En Android, si Veloq encuentra algo nuevo, como un récord hallado después de publicar la entrada simple, cambia la entrada mientras sigue en tu bandeja, sin sonido. Una entrada idéntica nunca se publica dos veces, así que una entrada descartada no vuelve. En iPhone, lo que hace una entrada descartada cuando aparece algo nuevo todavía no está comprobado, así que esta página no promete nada sobre ello.

## Qué sale del teléfono

{{diagram alert-is-posted}}

Para una biblioteca con notificaciones push, el teléfono le da al servidor un **token de notificaciones, su plataforma, el id del atleta y una clave push**, una clave aleatoria que el teléfono crea una vez y guarda en su propio almacenamiento seguro. El servidor los guarda {{fact recording.deviceTokenDays}} días, los renueva cuando ha pasado la mitad de ese tiempo al abrir la app, y guarda como mucho {{fact recording.devicesPerAthlete}} dispositivos por atleta.

Cuando intervals.icu le cuenta al servidor una actividad, el servidor envía al teléfono el nombre del evento, el id del atleta y el id de la actividad, sellados con la clave push del teléfono junto con la hora de envío, y en un iPhone con el título y el cuerpo de la línea simple. El mensaje pasa por Expo, y luego por Apple o Google, que ven que se envió un mensaje, su hora y su tamaño, pero no para quién es ni de qué actividad. El servidor tiene la clave, así que los ids quedan ocultos a las empresas que entregan el mensaje y no al servidor. Un teléfono con una versión que no enviaba clave recibe los campos sin sellar. El servidor recuerda unos minutos un evento que ya ha tratado, para que una repetición no se envíe dos veces. **La frase nunca está en el servidor.**

El teléfono abre los campos sellados por sí mismo. Un mensaje que no se abre con su clave no se tramita: Android no publica nada por él, y un iPhone muestra la línea simple del servidor sin nada descargado y sin actividad que abrir. Una vez que el teléfono ha abierto un push sellado, un push que llega con los ids sin sellar se trata igual, porque cualquiera que tenga el token de notificaciones y el id del atleta podría enviar uno. Eso vale hasta que el teléfono vuelva a registrarse en el servidor, así que un servidor que ha perdido la clave no deja al teléfono en silencio.

- **iPhone.** El servidor envía un simple "Activity Recorded", y una extensión de notificaciones del teléfono abre los campos sellados y lo reescribe como la frase, algo posible incluso después de cerrar la app a la fuerza. Si la reescritura falla, se queda la línea simple. Un teléfono reiniciado y todavía sin desbloquear no puede leer su clave push, así que muestra la línea simple. En un teléfono con la sesión cerrada en Veloq, la línea simple se publica sin la actividad que nombra, de modo que un toque abre la app y no una actividad que la biblioteca no tiene.
- **Android.** Un push silencioso despierta un worker, que construye el texto. Un registro hecho por una versión anterior, sin credencial, recibe en cambio un push visible. Tras una detención forzada, Android no entrega nada hasta que la app se vuelve a abrir.
- **Los eventos de fitness, bienestar, logros y ajustes** se sincronizan en silencio y no muestran nada.
- **Desactivar las notificaciones** quita el token. Si no se puede llegar al servidor, la app lo dice, y el registro caduca igualmente a los {{fact recording.deviceTokenDays}} días.

El teléfono también le pide un token de notificaciones a Expo. Veloq todavía no ha comprobado de extremo a extremo el lado del iPhone, y un iPhone puede mostrar dos entradas para una misma subida.
