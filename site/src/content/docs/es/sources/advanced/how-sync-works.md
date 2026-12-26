---
title: Cómo funciona la sincronización
description: Qué trae cada fuente, hasta dónde atrás, cada cuánto vuelve a preguntar y qué la detiene.
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Cada fuente trae sus datos a su manera. Ninguna necesita un servidor propio de Veloq: el teléfono le pregunta a la fuente y guarda la respuesta.

## intervals.icu

Una sincronización corre en el teléfono e informa mediante un estado que lee la app. Tiene pasos, y cada uno es independiente: si una petición falla, las demás guardan igualmente lo que obtuvieron. Un rechazo de tu inicio de sesión termina la ejecución, porque ningún paso posterior podría tener éxito.

El paso de actividades trae por defecto los últimos {{fact sync.activityDays}} días, y pedir un rango más antiguo amplía la ventana. El bienestar llega en peticiones de {{fact sync.wellnessDays}} días, y retrocede hasta tu actividad guardada más antigua.

El paso del calendario lee {{fact sync.calendarDaysBack}} días hacia atrás y {{fact sync.calendarDaysOn}} días hacia delante en su totalidad en cada sincronización, de modo que un emparejamiento o una edición hecha en intervals.icu llegue al teléfono. Una vez al día, o cuando actualizas el calendario, un índice más ligero de todo el calendario encuentra los eventos fuera de esa ventana. Un evento que ya no está se conserva y deja de dibujarse hacia delante. Con **{{label planExchange.switch}}** activado, una pasada envía entonces lo pendiente y vuelve a leer lo que cambió. Consulta [intercambiar planes](../../exchanging-plans/).

Las cinco actividades más recientes se preparan primero, con su detalle, su trazado y sus intervalos, para que puedas abrir cualquiera sin red en cuanto aparece la primera pantalla.

### Cuándo espera una sincronización

- Sin red, no se envía nada. Lo que vuelve a preguntar es el regreso de la conexión.
- Tras un rechazo del servicio, la sincronización espera su enfriamiento.
- Cuando una sincronización ha gastado su propia cuota de peticiones, reiniciar no la arranca antes, porque se detendría en el mismo punto. Tirar para refrescar sí la arranca.
- Un cuerpo que el servicio dice que no existe, con un 404 o un 410, se pide una vez cada vez que arranca la app, no en cada sincronización.

## Garmin

Una clave de Garmin trae actividades al teléfono en pasadas. Una pasada pide las actividades desde el día hasta el que listó la última vez, y mira {{fact garmin.overlapDays}} días más atrás, porque una actividad puede subirse días después de hacerse. Una actividad que el teléfono ya tiene no se descarga de nuevo.

La primera pasada lista {{fact garmin.firstWindowDays}} días. Detrás, una carga retroactiva retrocede un mes cada vez hasta tu actividad más antigua. Conserva el mes que ha terminado, así que si la app se detiene la siguiente pasada empieza en el mes siguiente, y un mes que estaba a medias se vuelve a listar saltando las actividades guardadas.

Una actividad escrita a mano en la app de Garmin no tiene archivo que descargar, así que se guarda a partir de la entrada que Garmin lista para ella: su nombre, deporte, inicio, duración y distancia. Cada pasada también lee el nombre y el deporte que Garmin lista para las actividades que tiene de Garmin y sigue un cambio de nombre o de deporte hecho allí, salvo un nombre o un deporte que editaste en Veloq. Una actividad borrada en Garmin se queda en la biblioteca, porque una pasada nunca quita una por faltar en una lista, y un cambio hecho en una actividad más antigua que los días que lista una pasada no se sigue.

Una pasada se detiene cuando fallan cinco descargas seguidas, porque entonces Garmin está respondiendo errores. Una actividad cuyo original nunca se descarga o nunca se decodifica se reintenta en pasadas posteriores y se abandona tras {{fact garmin.skipsToGiveUp}}. Cuando Garmin rechaza una petición, la pasada espera a que termine la retención y sigue.

Con **{{label experimental.garminBackgroundCheck.title}}** activada, las notificaciones activadas y una clave de Garmin, un despertar en segundo plano ejecuta una comprobación más ligera en lugar de una pasada. Lista solo los últimos días locales de Garmin, descarga el original de cada actividad que le falta a la biblioteca y que todavía es noticia, lo guarda y lo anuncia. No hace carga retroactiva, no pide bienestar, y no mueve ni la marca de agua, ni el cursor de la carga retroactiva, ni el recuento de pasadas fallidas de una actividad, así que la siguiente pasada completa encuentra las mismas actividades ya guardadas y sigue desde donde estaba. Una comprobación que se topa con la retención de Garmin no envía nada.

El bienestar viene de Garmin sea cual sea la otra fuente que sirva la biblioteca. Cada pasada vuelve a pedir los últimos {{fact garmin.wellnessTrailingDays}} días, porque Garmin rellena la VFC y el sueño de una noche a la mañana siguiente. Cada pasada también retrocede un año más, hasta que dos años seguidos responden vacíos o se llega al día de tu actividad más antigua. Qué fuente muestra un día se decide aparte, en [qué cifra gana](../which-figure-wins/).

## Archivos importados

Un archivo no tiene origen del que sincronizar, así que no hay nada que sincronizar: un archivo se guarda cuando lo importas.

## Grabaciones que salen

Una actividad que grabas se puede enviar a intervals.icu. Se pone en cola, y una subida fallida se reintenta sola. La espera se duplica tras cada intento a partir de una base de {{fact uploads.firstRetrySeconds}} segundos, y tiene un tope de {{fact uploads.longestWaitMinutes}} minutos. Tras {{fact uploads.automaticRetries}} intentos automáticos se aparca como fallida y espera por ti. Una subida fallida nunca pierde la grabación.

## Quitar una fuente

Quitar una fuente hace que deje de añadir nada. No borra lo que trajo: las actividades y las cifras se quedan en la biblioteca, y volver a añadir la fuente usa la misma fila. Sus últimos umbrales, peso y datos de perfil también se quedan guardados, y solo responden cuando ninguna fuente conectada ni ningún día de bienestar da la cifra. Al volver a añadir la fuente pasan de nuevo al primer lugar.
