---
title: Tareas en segundo plano
description: Qué lista la pantalla de tareas en segundo plano, qué muestra la página de una tarea y qué dice el detalle de una ejecución sobre cómo terminó.
sidebar:
  order: 1
translatedFrom: 4de81265c2a78b12b683f2310b42804831ea785f
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
---

Casi nunca tienes que hacer nada. Veloq hace algunas cosas sin que se lo pidas: trae las actividades nuevas, descarga las lecturas que les faltan, encuentra tus secciones y escribe las copias de seguridad. La pantalla de tareas en segundo plano te dice si algo de eso te necesita, y luego qué se está ejecutando y qué espera.

## Abrir la pantalla

La marca de tareas en segundo plano está en la barra de título de Inicio, Forma física, Insights, Mapa y Ajustes. Púlsala y la barra que se despliega de ella abre la pantalla.

## El titular

La pantalla se abre con una sola línea. **{{label backgroundJobs.headlineNothing}}** significa que ninguna tarea espera algo de ti. Si no, dice por ejemplo "1 tarea te necesita". Debajo, una segunda línea cuenta lo que se ejecuta y lo que espera, como "2 en marcha, 3 en espera".

{{walk background-jobs}}

## Qué te pide cada bloque

- **{{label backgroundJobs.needsYou}}**: una tarea que se detuvo antes de tiempo, o una retenida porque Garmin rechazó la clave. Ábrela y usa el control que ofrece. Nada más en la pantalla te pide actuar.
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

- **{{label backgroundJobs.page.progress}}**: cuántas actividades van hechas del total y, mientras se ejecuta, el ritmo y el tiempo que falta.
- **{{label backgroundJobs.page.limits}}**: la parte de las solicitudes del día a intervals.icu que la tarea ha usado y cuándo se reinicia, una retención cuando el servidor o el límite de solicitudes la ha detenido, y la tarea tras la que espera.
- **{{label backgroundJobs.errors.title}}**: qué salió mal, agrupado por motivo con un conteo. Al pulsar un motivo se abren las actividades que fallaron por él.
- **{{label backgroundJobs.page.runs}}**: las ejecuciones más recientes, cada una con cuándo se ejecutó, qué hizo, cómo terminó y cuánto tardó. **{{label backgroundJobs.page.olderRuns}}** trae las anteriores.

La descarga de Garmin ofrece Pausar y Cancelar ejecución mientras se ejecuta. Una pausa dura hasta que reanudes, y Reanudar sigue desde el mes al que llegó la descarga. Cancelar ejecución termina la pasada y no deja nada retenido. Cuando Garmin rechaza la clave, la página ofrece un enlace a la página de Garmin, donde se cambia la clave.

Qué hace cada control:

- **{{label backgroundJobs.controls.pause}}** hace que la tarea deje de pedir más hasta que la reanudes.
- **{{label backgroundJobs.controls.resume}}** sigue desde donde se detuvo.
- **{{label backgroundJobs.controls.runNow}}** inicia la tarea ya, en lugar de esperar su turno.
- **{{label backgroundJobs.controls.cancelRun}}** termina la ejecución en su siguiente punto seguro. Lo que se pierde al cancelar depende de la tarea. Una búsqueda de secciones cancelada descarta el trabajo hecho hasta ese momento, una copia de seguridad cancelada descarta el archivo que se estaba escribiendo, una reconstrucción cancelada se ejecuta de nuevo en el siguiente arranque, y una importación cancelada conserva lo que ya está guardado.
- **{{label backgroundJobs.controls.retryFailed}}** vuelve a pedir las actividades que la tarea dio por perdidas.

Un control que no se puede usar dice por qué: la tarea espera tras otra, la coincidencia de rutas está desactivada, no hay nada que hacer, no tienes conexión o no has iniciado sesión, o una retención dura hasta una hora que indica.

{{walk background-job-page}}

## La copia de seguridad

La tarea de copia de seguridad se ejecuta mientras Veloq escribe el archivo de copia en tu teléfono y mientras envía una copia a cada destino. Escribir el archivo no es el final. Un destino que no ha recibido su copia impide que la tarea figure como terminada:

- Mientras falte una copia por enviar, la tarea espera, y la siguiente sincronización, arranque o reconexión la envía de nuevo. Sin conexión, espera a que vuelva.
- Un destino que rechaza el inicio de sesión, está lleno o no se puede alcanzar en su carpeta o ruta te necesita de inmediato. La tarea pasa al bloque de las que te necesitan y nombra ese destino.
- Un destino que no respondió solo te necesita cuando lleva tres días fallando, así que una noche sin conexión nunca sale en rojo. La pantalla Copia de seguridad y restauración da la misma respuesta.

Cancelar ejecución también detiene el envío, una vez terminado el destino en curso. Los destinos a los que no llegó siguen debiendo su copia.

## El detalle de una ejecución

Al pulsar una ejecución se abre su detalle:

- **{{label backgroundJobs.run.why}}**: el motivo por el que terminó la ejecución, y qué dejó para una ejecución posterior, o que no dejó nada.
- **{{label backgroundJobs.run.when}}**: cuándo empezó y terminó, y cuánto tardó.
- **{{label backgroundJobs.run.counts}}**: lo que asumió, añadió, cambió, retiró y falló, cada cosa en la unidad que cuenta la tarea, como actividades, secciones, teselas o archivos. Un conteo que la tarea no mide no se muestra.

Una sincronización nombra las actividades que añadió y cambió, cuenta como retiradas las que salieron de intervals.icu, y deja una ejecución incluso cuando solo quitó. Las actividades quitadas se nombran en el historial propio de la actividad.

Bajo los conteos, la ejecución nombra lo que tocó, un grupo por cada tipo de cosa y lo que hizo con ella. **{{label backgroundJobs.run.groups.trigger}}** nombra las actividades que la despertaron. Las secciones y rutas que formó, recortó de nuevo, fusionó o disolvió salen de sus propios historiales, así que una sección que recortaste a mano en el mismo segundo sigue siendo tuya y no figura como de la ejecución. Cada grupo da su conteo completo y los primeros 50, y **{{label backgroundJobs.run.showMore}}** trae el resto.

Al pulsar una sección se abre ese mismo cambio en el historial de la sección, y funciona también con una sección que ya no existe. Una ruta, una actividad y una grabación abren sus propias páginas. Una actividad quitada desde entonces aparece por su nombre y no abre nada.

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
- Falló, con el motivo indicado.

Una ejecución registrada antes de que Veloq guardara el final de cada una dice "{{label backgroundJobs.run.end.unknown}}".
