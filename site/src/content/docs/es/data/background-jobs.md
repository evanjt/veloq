---
title: Tareas en segundo plano
description: Qué lista la pantalla de tareas en segundo plano, qué muestra la página de una tarea y qué dice el detalle de una ejecución sobre cómo terminó.
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Casi nunca tienes que hacer nada. Veloq hace algunas cosas sin que se lo pidas: trae las actividades nuevas, descarga las lecturas que les faltan, encuentra tus secciones y escribe las copias de seguridad. La pantalla de tareas en segundo plano te dice si algo de eso te necesita, y luego qué se está ejecutando y qué espera.

## Abrir la pantalla

La marca de tareas en segundo plano está en la barra de título de Inicio, Forma física, Insights, Mapa y Ajustes. Púlsala y la barra que se despliega de ella abre la pantalla.

## El titular

La pantalla se abre con una sola línea. **{{label backgroundJobs.headlineNothing}}** significa que ninguna tarea espera algo de ti. Si no, dice por ejemplo "1 tarea te necesita". Debajo, una segunda línea cuenta lo que se ejecuta y lo que espera, como "2 en marcha, 3 en espera".

{{walk background-jobs}}

## Qué te pide cada bloque

- **{{label backgroundJobs.needsYou}}**: una tarea que se detuvo antes de tiempo, una retenida porque Garmin rechazó la clave, o el cambio automático de Garmin tras apagarse solo. Ábrela y usa el control que ofrece. Nada más en la pantalla te pide actuar.
- **{{label backgroundJobs.runningNow}}**: tareas que trabajan ahora, con una barra y un conteo. No necesitan nada de ti.
- **{{label backgroundJobs.waitingBlock}}**: tareas con trabajo pendiente que arrancan solas, cuando se reinicia la cuota diaria de solicitudes, cuando vuelves a tener conexión o cuando termina otra tarea. Cada fila dice qué espera.
- **{{label backgroundJobs.recent}}**: las últimas tres ejecuciones que añadieron, cambiaron o quitaron algo. Al pulsar una se abre esa ejecución.

Una tarea aparece en un solo bloque. Una tarea que pausaste dice **{{label backgroundJobs.row.paused}}** y queda en Todas las tareas hasta que la reanudes.

## Todas las tareas

**{{label backgroundJobs.allJobs}}** empieza plegado. Ábrelo para ver todas las demás tareas, en los grupos **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** y **{{label backgroundJobs.group.backupsAndExports}}**. Cada fila dice cuándo se ejecutó la tarea por última vez, o "{{label backgroundJobs.notNeededYet}}" si no ha tenido nada que hacer. Muchas tareas descansan para siempre. Una tarea de una función que no usas nunca se ejecuta.

## Después de una actualización o una restauración

Dos tareas de **{{label backgroundJobs.group.libraryUpkeep}}** solo tienen trabajo cuando una actualización o una restauración les deja algo pendiente. El resto del tiempo descansan.

| Tarea | Qué hace |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Calcula los mejores esfuerzos, los tiempos por zona, las cifras de curvas y la línea del mapa de las actividades guardadas antes de que Veloq los conservara, a partir de lo que ya está en tu teléfono. Su barra cuenta actividades. **{{label backgroundJobs.controls.runNow}}** la inicia al instante. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Trae el resto de tu biblioteca tras una reconstrucción. La sincronización, la búsqueda de secciones y las descargas esperan a que termine, y sus filas la nombran. No se puede detener, porque si no volverían a traer lo que ella está trayendo. |

## La página de una tarea

Al pulsar una fila se abre la página de esa tarea. Dice para qué sirve la tarea y luego muestra:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: la sección Source nombra el servicio del que la tarea saca sus datos: intervals.icu, Garmin, el servidor de teselas del mapa o los lugares que elegiste para las copias de seguridad. Una tarea que no pide nada a ningún servicio dice "{{label backgroundJobs.page.source.thisDevice}}". La sincronización, las lecturas, las descargas de desnivel y la nueva descarga también dicen "{{label backgroundJobs.page.source.weather}}". El clima llega dentro de los datos de actividad que intervals.icu ya envía. Ninguna tarea lo busca.
- **{{label backgroundJobs.page.progress}}**: cuántas actividades van hechas del total y, mientras se ejecuta, el ritmo y el tiempo que falta.
- **{{label backgroundJobs.page.limits}}**: la parte de las solicitudes del día a intervals.icu que la tarea ha usado y cuándo se reinicia, una retención cuando el servidor o el límite de solicitudes la ha detenido, y la tarea tras la que espera.
- **{{label backgroundJobs.errors.title}}**: qué salió mal, agrupado por motivo con un conteo. Al pulsar un motivo se abren las actividades que fallaron por él.
- **{{label backgroundJobs.page.runs}}**: las ejecuciones más recientes, cada una con cuándo se ejecutó, qué hizo, cómo terminó y cuánto tardó. **{{label backgroundJobs.page.olderRuns}}** trae las anteriores.

Una espera se dice una sola vez, bajo el título, como "Las descargas de hoy las agotó otro dato de actividades, se reanuda a las 11:18". **{{label backgroundJobs.page.limits}}** guarda la parte usada y cuándo se reinicia, y un control que no se puede usar da su propio motivo.

**{{label backgroundJobs.jobTitle.originalFiles}}** dice por qué existe: desde la versión 0.5, Veloq guarda en tu teléfono el archivo original de cada actividad, para que tu biblioteca sea tuya y puedas respaldarla. Los archivos llegan de a pocos en segundo plano, y nada más espera por ellos.

### Dejar en paz una actividad fallida

Algunas actividades nunca se descargarán: el servidor las rechaza siempre, o el archivo no se puede leer. En las descargas de recorrido, lecturas, desnivel y archivo original, cada actividad de una lista de errores tiene **{{label backgroundJobs.errors.leaveAlone}}**. La tarea entonces deja de pedirla y de contarla como error, y **{{label backgroundJobs.controls.retryFailed}}** la deja fuera. No se borra nada.

Las actividades dejadas en paz se cuentan al pie de los errores. Al pulsar esa línea se listan, cada una con **{{label backgroundJobs.errors.askAgain}}**, que la devuelve a los errores. Una versión nueva de la actividad en intervals.icu la devuelve sola.

La descarga de Garmin ofrece Pausar y Cancelar ejecución mientras se ejecuta. Una pausa dura hasta que reanudes, y Reanudar sigue desde el mes al que llegó la descarga. Cancelar ejecución termina la pasada y no deja nada retenido. Cuando Garmin rechaza la clave, la página ofrece un enlace a la página de Garmin, donde se cambia la clave.

**{{label backgroundJobs.jobTitle.garminSwap}}** tiene una fila bajo **{{label backgroundJobs.group.syncAndDownloads}}** solo mientras la actualización de Garmin está elegida en las funciones experimentales. **{{label backgroundJobs.controls.pause}}** y **{{label backgroundJobs.controls.resume}}** apagan y encienden el cambio automático, el mismo interruptor que en la página de Garmin, y **{{label backgroundJobs.controls.runNow}}** revisa de inmediato las últimas 48 horas de importaciones de Garmin. Cuando Garmin o intervals.icu rechaza un cambio, el interruptor se apaga solo, la fila pasa a **{{label backgroundJobs.needsYou}}** y su página dice por qué. Reanudar lo enciende de nuevo.

Qué hace cada control:

- **{{label backgroundJobs.controls.pause}}** hace que la tarea deje de pedir más hasta que la reanudes.
- **{{label backgroundJobs.controls.resume}}** sigue desde donde se detuvo.
- **{{label backgroundJobs.controls.runNow}}** inicia la tarea ya, en lugar de esperar su turno. También se ofrece tras una cancelación, en la reconstrucción, el mapa sin conexión y las subidas de grabaciones.
- **{{label backgroundJobs.controls.cancelRun}}** termina la ejecución en su siguiente punto seguro. Lo que se pierde al cancelar depende de la tarea. Una búsqueda de secciones cancelada descarta el trabajo hecho hasta ese momento, una copia de seguridad cancelada descarta el archivo que se estaba escribiendo, una reconstrucción cancelada espera hasta que pulses **{{label backgroundJobs.controls.runNow}}** o al siguiente arranque, y una importación cancelada conserva lo que ya está guardado.
- **{{label backgroundJobs.controls.slowerPace}}** devuelve la puesta al día de una actualización al ritmo más lento, que se mantiene dentro de la cuota diaria.
- **{{label backgroundJobs.controls.retryFailed}}** vuelve a pedir las actividades que la tarea dio por perdidas.
- **{{label backgroundJobs.controls.downloadMoreToday}}** deja que la tarea de archivos originales use lo que queda de las solicitudes de hoy, más allá de su cantidad diaria habitual, e inicia una pasada de inmediato. La línea de debajo dice cuántas más usa. Cuando hoy no queda margen aparece en gris con la hora en que se reinicia el día. Está en la página de archivos originales y en Catching up en Backup & restore.

Un control que no se puede usar dice por qué: la tarea espera tras otra, la coincidencia de rutas está desactivada, no hay nada que hacer, no tienes conexión o no has iniciado sesión, o una retención dura hasta una hora que indica.

{{walk background-job-page}}

## La copia de seguridad

La tarea de copia de seguridad se ejecuta mientras Veloq escribe el archivo de copia en tu teléfono y mientras envía una copia a cada destino. Escribir el archivo no es el final. Un destino que no ha recibido su copia impide que la tarea figure como terminada:

- Mientras falte una copia por enviar, la tarea espera, y la siguiente sincronización, arranque o reconexión la envía de nuevo. Sin conexión, espera a que vuelva.
- Un destino que rechaza el inicio de sesión, está lleno o no se puede alcanzar en su carpeta o ruta te necesita de inmediato. La tarea pasa al bloque de las que te necesitan y nombra ese destino.
- Un destino que no respondió solo te necesita cuando lleva tres días fallando, así que una noche sin conexión nunca sale en rojo. La pantalla Copia de seguridad y restauración da la misma respuesta.

En la página propia de la copia de seguridad, **{{label backgroundJobs.page.destinations}}** lista cada destino. Uno que recibió su copia dice enviada, con la hora. Uno al que se le debe una copia dice pendiente desde una fecha, con **{{label backgroundJobs.page.sendAgain}}**, que reintenta las copias pendientes. **{{label backgroundJobs.page.backupSettings}}** abre los ajustes de la copia, donde eliges los destinos.

Cancelar ejecución también detiene el envío, una vez terminado el destino en curso. Los destinos a los que no llegó siguen debiendo su copia.

## El detalle de una ejecución

Al pulsar una ejecución se abre su detalle:

- **{{label backgroundJobs.run.why}}**: el motivo por el que terminó la ejecución, y qué dejó para una ejecución posterior, o que no dejó nada.
- **{{label backgroundJobs.run.when}}**: cuándo empezó y terminó, y cuánto tardó.
- **{{label backgroundJobs.run.counts}}**: lo que asumió, añadió, cambió, retiró y falló, cada cosa en la unidad que cuenta la tarea, como actividades, secciones, teselas o archivos. Un conteo que la tarea no mide no se muestra. Una reconstrucción cuyos conteos esperan al desnivel muestra **{{label backgroundJobs.run.countsOwed}}** en su lugar, hasta que termine la descarga.
- **{{label backgroundJobs.run.size}}**: para una tarea que se ejecuta por partes, la **{{label backgroundJobs.run.partLabel}}** que tomó (el registro, las actividades o el bienestar de una copia de seguridad, el terreno o la base de un mapa sin conexión) y los **{{label backgroundJobs.run.bytes}}**, en unidades decimales. La fila de la ejecución en la página de la tarea muestra los mismos dos en una línea. Una ejecución anterior a que Veloq los guardara no muestra ninguno.
- **{{label backgroundJobs.run.phases}}**: para una ejecución que cronometró sus pasos, cada paso en el orden en que se ejecutó con lo que tardó. Un paso de menos de un segundo lo dice.

Una sincronización nombra las actividades que añadió y cambió, cuenta como retiradas las que salieron de intervals.icu, y deja una ejecución incluso cuando solo quitó. Las actividades quitadas se nombran en el historial propio de la actividad.

Bajo los conteos, la ejecución nombra lo que tocó, un grupo por cada tipo de cosa y lo que hizo con ella. **{{label backgroundJobs.run.groups.trigger}}** nombra las actividades que la despertaron. Las secciones y rutas que formó, recortó de nuevo, fusionó o disolvió salen de sus propios historiales, así que una sección que recortaste a mano en el mismo segundo sigue siendo tuya y no figura como de la ejecución. Cada grupo da su conteo completo y los primeros 50, y **{{label backgroundJobs.run.showMore}}** trae el resto.

Al pulsar una sección se abre ese mismo cambio en el historial de la sección, y funciona también con una sección que ya no existe. Una ruta, una actividad y una grabación abren sus propias páginas. Una actividad quitada desde entonces aparece por su nombre y no abre nada.

Los errores de una importación nombran el motivo propio del archivo: no es una actividad, una ruta, cambió desde el escaneo, se dejó fuera, no se decodificó, está cifrado, es demasiado grande o tiene un formato no admitido. Una ejecución que tocó una importación abre las entradas de esa importación.

Lo que falló es la lista propia de la ejecución: cada elemento con el motivo del fallo, que sigue ahí aunque una ejecución posterior lo saque adelante. Una ejecución anterior a que Veloq guardara lo que tocó cada una dice "{{label backgroundJobs.run.notListed}}", y en su lugar muestra los **{{label backgroundJobs.errors.title}}** que seguían pendientes en ese momento.

**{{label backgroundJobs.run.openJob}}** te lleva a la página de la tarea, donde están sus controles.

{{walk background-job-run}}

Una ejecución termina de una de estas formas:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, para un mapa sin conexión.
- Falló, con el motivo indicado.

Una ejecución registrada antes de que Veloq guardara el final de cada una dice "{{label backgroundJobs.run.end.unknown}}".

## Lo que encontró la comprobación de la biblioteca

La página de la comprobación de la biblioteca se abre con una frase sobre la última comprobación: cuándo se ejecutó y si no encontró nada malo, reconstruyó un índice, encontró filas que rompen las reglas de la biblioteca, encontró daños o no pudo ejecutarse y lo intentará de nuevo. Los índices que reconstruyó y las líneas que informó SQLite quedan tras **Technical details**.

Una reconstrucción de la biblioteca que no pudo conservar algunas actividades tiene una fila en esa página. Púlsala para listar lo que se perdió, cada actividad por día, deporte y fuente.

## El registro completo

**{{label backgroundJobs.log.open}}**, la última fila de la pantalla, abre todo lo que ha hecho Veloq, lo más nuevo primero y agrupado por día. Una ejecución y las secciones, rutas y actividades que cambió forman una entrada. Un cambio que no hizo ninguna ejecución va solo: una sección que renombraste, una actividad que tu fuente quitó. Las alertas de actividades nuevas, las comprobaciones de Garmin, un archivo de biblioteca reconstruido, una actualización de la app, una copia restaurada y un borrado de datos derivados tienen cada uno su línea.

Las fichas de arriba lo reducen a **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** o **{{label backgroundJobs.log.filter.problems}}**. Las ejecuciones que no cambiaron nada y las cosas menores se quedan fuera del camino hasta que actives **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** trae las entradas anteriores a las mostradas.

Al pulsar una entrada se abre aquello de lo que trata: una ejecución abre su detalle, y una sección, ruta o actividad abre su propia página. Lo que la biblioteca ya no guarda es texto plano y no abre nada.

La página de una tarea termina con **{{label backgroundJobs.log.openJob}}**, que abre el registro solo con las ejecuciones de esa tarea.

El pie dice cuándo empieza el registro. El registro pertenece a la biblioteca de este teléfono y ninguna copia de seguridad lo lleva, así que una copia restaurada lo empieza de nuevo. Cerrar sesión lo vacía.
