---
title: La pantalla Plan
description: Una semana de tu plan junto a lo que hiciste, cómo abrirla y cómo añadir a la semana o copiar otra.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

El plan de una semana está en la pestaña Forma física como la tarjeta **{{label weekPlan.title}}**. La pantalla **{{label plan.title}}** es la misma semana a tamaño completo, con lo que planificaste junto a lo que hiciste.

## Cómo llegar

Hay dos maneras de entrar:

- **{{label plan.open}}**, al pie de la tarjeta **{{label weekPlan.title}}**. Abre la semana que muestra la tarjeta, así que pasa primero la tarjeta a otra semana y la pantalla la sigue.
- **{{label plan.title}}** en el menú de la parte superior de la pestaña Forma física. Abre esta semana.

{{walk fitness-plan}}

## Las tres cifras

Arriba de la pantalla, bajo las fechas de la semana:

- **{{label plan.planned}}** es el tiempo planificado sumado, con cuántas entradas tenían un tiempo que sumar (un pie bajo la cifra dice, por ejemplo, "3 de 4 con tiempo"). Una entrada sin tiempo sigue contando como entrada, solo que no suma nada.
- **{{label plan.done}}** es el tiempo de todas las actividades de la semana, **{{label plan.allActivities}}**, planificadas o no.
- **{{label plan.target}}** es el objetivo de la semana. Un objetivo de tiempo para todos los deportes se muestra como tiempo. Cualquier otro conjunto de objetivos muestra cuántos hay, y una semana sin ninguno muestra un guion.

Un guion en cualquier parte de la pantalla significa que ninguna fuente dio esa cifra. Veloq no la rellena con una suposición.

## La nota de la semana

**{{label plan.weekNote}}** muestra la primera nota de la semana de tu plan, o un guion cuando no hay ninguna.

## Los días

Cada día de la semana tiene una fila, y un día con varias entradas tiene varias. Una entrada muestra su deporte, su nombre y dos columnas, **{{label plan.columnPlanned}}** y **{{label plan.columnDone}}**. Toca una para abrir su día.

En la hoja del día, una entrada cuya grabación siguió sus pasos tiene además una fila por paso, lo planificado junto a lo hecho, con las palabras del propio paso. Un paso al que la grabación nunca llegó dice **{{label activityDetail.planSteps.notReached}}**. Nada se puntúa, se marca ni se colorea.

Un día sin nada planificado muestra un más. Tócalo para añadir una entrada a ese día. Las entradas sin día van bajo **{{label weekPlan.anyDay}}**, al final.

Cuando el día de una entrada ya pasó y no se emparejó ninguna actividad con ella, su columna de hecho muestra un guion, que se lee como **{{label plan.noActivityPaired}}**. Una entrada que aún está por delante no muestra nada ahí todavía.

Abre un día y cada entrada tiene una tablita, con **{{label weekPlan.planned}}** a la izquierda y **{{label weekPlan.done}}** a la derecha, sin diferencia, porcentaje ni color entre ellas. Las filas son **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** y **{{label metrics.trainingLoad}}**, y luego una fila por ejercicio en una sesión de fuerza, con las series que planificaste junto a las series que registraste. Una cifra que ninguna fuente dio es un guion, nunca una suposición. Una entrada sin nada planificado quita la columna de lo planificado.

**{{label plan.otherActivities}}** cuenta lo que hiciste y ninguna entrada reclamó. Tócalo para abrirlas.

Una sesión abierta de esta semana tiene, junto a **{{label weekPlan.start}}**, **{{label weekPlan.placesRow}}**. Abre tus propias rutas y secciones que empiezan a menos de 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, primero la que mejor encaja con esa sesión, diez como máximo. Cada fila es una línea: nombre, longitud, a qué distancia y por qué encaja, con la cifra planificada junto a la del lugar. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** y **{{label weekPlan.placesClimbs}}** reducen la lista a secciones de ese tipo. Abrir la hoja nunca pide tu ubicación. Usa una posición que el móvil ya tiene, y si no mira alrededor de donde sueles salir, y dice cuál. **{{label weekPlan.placesNearMe}}** aparece cuando no se usó ninguna posición, y su toque es el único que puede pedirla. **{{label weekPlan.startHere}}** en una fila de ruta abre Grabar para esa sesión con la ruta ya seguida, y la lista de rutas de Grabar se abre entonces con **{{label recording.routeOverlay.fitsPlan}}**. Una fila de sección no tiene ese botón, porque una sección no se sigue en el móvil.

¿Decidiste el martes dónde harás las cuestas del sábado? **{{label weekPlan.placeChoose}}** en una fila mantiene esa ruta o sección en la sesión, y la hoja del día muestra entonces su nombre donde estaba **{{label weekPlan.placesRow}}**. **{{label weekPlan.start}}** en una sesión con una ruta elegida abre Grabar con esa ruta ya seguida. La fila elegida dice **{{label weekPlan.placeClear}}**, que quita la elección. Cada cambio tiene un Deshacer. La elección es parte de tu plan, así que va en cada copia y vuelve con una restauración. Una sección que se retira después, o una ruta que se reagrupa, simplemente deja de mostrarse, y reaparece si la detección la devuelve.

## Carreras

Una carrera lleva su letra en palabras: **{{label weekPlan.raceNoLetter}}**, y luego A, B o C, en la semana, en su día y en Semanas. Una carrera sin letra dice solo **{{label weekPlan.raceNoLetter}}**.

Toca una carrera para abrir su propia hoja en lugar de su día. Cuenta atrás hasta la línea de salida desde tu propio hoy: un número de días por delante, **{{label plan.race.today}}** en el día, y **{{label plan.race.past}}** cuando ya pasó. Debajo están **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** y **{{label plan.race.finish}}**, cada uno guardando su sitio con un guion hasta que haya algo que mostrar, y tu nota cuando escribiste una.

**{{label plan.race.finish}}** es el tiempo de reloj de las actividades emparejadas con la carrera, paradas incluidas. Una carrera hecha en partes, por ejemplo natación, tramo de bici y carrera a pie, suma sus tramos y lista cada uno bajo **{{label plan.race.legs}}**. Si algún tramo no tiene tiempo de reloj, el tiempo final queda en blanco en vez de adivinado.

Desde la hoja:

- **{{label weekPlan.start}}** empieza a grabarla, en una carrera de esta semana sin nada emparejado todavía.
- **{{label weekPlan.chooseActivity}}** empareja con ella una actividad que ya hiciste.
- **{{label weekPlan.edit}}** abre en el editor una carrera tuya. Una carrera de una fuente solo se cambia allí.
- **{{label plan.race.weeksBefore}}** abre Semanas con la semana de la carrera al pie, así que la preparación queda encima.

La próxima carrera también encabeza la lista de Semanas. Tócala para abrir la misma hoja.

## Mover y copiar una entrada

Mantén pulsada una entrada tuya para abrir su menú: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** y **{{label weekPlan.remove}}**. Un lector de pantalla lista las mismas opciones como acciones de la fila. Una entrada que vino de una fuente no tiene menú. Un entrenamiento de intervals.icu sí se puede cambiar solo en Veloq desde su día, como dice la sección siguiente.

**{{label weekPlan.pickDay}}** y **{{label weekPlan.copyTitle}}** abren una hoja con una semana para recorrer y sus días. La hoja dice qué caerá en el día, y cuántas copias son nuevas y cuántas ya coinciden con una entrada de allí, antes de que confirmes. Un movimiento o una copia que llenaría de más una semana se rechaza entero.
## Entrenamientos de intervals.icu

Un entrenamiento que tu entrenador o un plan de entrenamiento puso en intervals.icu pertenece a intervals.icu, así que Veloq no lo cambia allí. Abre su día y aun así puedes adaptarlo a la semana que de verdad estás teniendo, solo en Veloq:

- **{{label weekPlan.standInMove}}** lo pone en otro día. Los intervalos del jueves pueden pasar al sábado.
- **{{label weekPlan.standInChange}}** cambia su nombre, tiempo, hora de inicio o descripción.
- **{{label weekPlan.standInHide}}** lo quita de la semana.

Bajo el entrenamiento, una línea dice qué pasó, por ejemplo "Cambiado en Veloq. intervals.icu aún tiene el martes." **{{label weekPlan.standInOriginal}}** quita tu cambio y muestra el entrenamiento como lo tiene intervals.icu. Cada uno de estos tiene su propio Deshacer, y un entrenamiento oculto vuelve con él.

Un entrenamiento cambiado se cuenta una vez en las cifras de la semana, en el día en que lo pusiste. Uno oculto no está en ninguna. Tu cambio se guarda en Veloq y en su copia de seguridad. Mientras tu plan no se mantenga al día con intervals.icu, nunca se envía allí. La descripción que ves es la del entrenador con tu edición encima, nunca una copia recortada.

### Cuando tu plan se mantiene al día

Con **{{label planExchange.switch}}** activado, en la página Plan de entrenamiento, los botones dicen **{{label weekPlan.exchangeMove}}** y **{{label weekPlan.exchangeChange}}**, y el cambio va a intervals.icu además de verse aquí de inmediato. Ocultar se queda en Veloq.

Con el interruptor activado, el día de un entrenamiento recibido también ofrece **{{label planExchange.deleteAction}}**. Pregunta primero, bajo **{{label planExchange.deleteTitle}}**, porque intervals.icu no puede devolver un entrenamiento borrado, y puede que otra persona lo esté viendo allí. **{{label planExchange.deleteConfirm}}** oculta el entrenamiento aquí al instante y muestra un Deshacer durante unos segundos. Si deshaces dentro de ese tiempo, no se envía nada. Cuando se acaba el tiempo, Veloq borra el entrenamiento en intervals.icu, y aquí queda oculto para siempre. **{{label common.cancel}}** no escribe nada.

Si intervals.icu lo rechaza, el entrenamiento se queda en tu calendario, se vuelve a dibujar aquí, y el panel de notificaciones lo dice. Un entrenamiento que ya no estaba allí simplemente desaparece.

Un borrado pendiente no se guarda en una copia de seguridad.

Veloq vuelve a leer el evento justo antes de enviar, y envía solo los campos que cambiaste. Un movimiento envía el nuevo inicio y el nuevo final juntos, con los mismos días de diferencia. Un cambio de nombre envía el nombre. Las etiquetas, el color, los adjuntos y el resto de la descripción del entrenador se dejan como están. Cuando intervals.icu responde con tu cambio, el entrenamiento se muestra como lo tiene intervals.icu.

Si alguien cambió el mismo campo en intervals.icu desde que hiciste el tuyo, no se envía nada. La línea bajo el entrenamiento dice que cambió en ambos lados, y eliges **{{label planExchange.useTheirs}}** o **{{label planExchange.keepMine}}**. Un entrenamiento que hizo otra persona pregunta antes de que su nombre o descripción cambien allí, porque esa persona también lo ve.

Algunas cosas se quedan en Veloq, y la línea lo dice:

- Un entrenamiento que su fuente bloquea. Los botones conservan sus nombres de solo Veloq.
- Una edición de la descripción cuando la descripción cambió en intervals.icu desde entonces. Tus otros cambios sí van.
- Los pasos que reemplazaste, porque en intervals.icu los pasos viven dentro de la descripción.
- Un cambio que intervals.icu rechaza. No se vuelve a intentar hasta que lo pidas.

Un cambio que hiciste mientras mantener al día estaba desactivado, o uno que volvió con una restauración, no se envía solo. Su día ofrece **{{label planExchange.sendChange}}**.

Si intervals.icu cambia el entrenamiento después, la línea bajo él lo dice. Una grabación iniciada desde un entrenamiento cambiado no se vincula al evento de intervals.icu, porque lo que hiciste ya no es lo que planificaba.

Las marcas de enfermedad y lesión se muestran tal como llegan y no se pueden cambiar ni ocultar.

## Cuando tu entrada y una recibida son la misma sesión

Planificaste un entrenamiento tú mismo y tu entrenador puso el mismo entrenamiento en intervals.icu. Abre el día de tu propia entrada y **{{label weekPlan.sameAsPick}}** lista las sesiones recibidas de la semana. Elige una y las dos se dibujan como una: tu entrada, con la línea "Igual que nombre de la sesión en intervals.icu" debajo, tomando la actividad que respondió a cualquiera de las dos. No se envía nada a intervals.icu y ningún texto se mueve.

**{{label weekPlan.notTheSame}}** retira esa palabra, y ambas entradas se dibujan de nuevo. Cada una tiene su propio Deshacer. La palabra se guarda en Veloq y en su copia de seguridad. Las marcas de enfermedad y lesión nunca se ofrecen.

## Repetir una sesión

Bajo **{{label weekPlan.more}}** en la hoja de la entrada, **{{label weekPlan.repeats}}** convierte una sesión en una serie. Elige **{{label weekPlan.repeatEveryWeek}}** o **{{label weekPlan.repeatEverySecond}}**, marca los días de la semana extra que quieras, y pasa el número de semanas. La hoja dice cuántas entradas añadirá y la fecha de la última, y una repetición que llenaría de más una semana se rechaza entera.

Cada entrada de una serie es suya, con su propio entrenamiento, así que cambiar una nunca cambia las demás a menos que lo pidas. En una entrada de serie, **{{label weekPlan.scopeOne}}** es lo predeterminado para una edición, un movimiento y una eliminación. **{{label weekPlan.scopeLater}}** alcanza la entrada y todas las posteriores, y dice primero cuántas cambiarán. Las entradas anteriores se quedan como estaban.

## Copiar una semana

**{{label weekPlan.copy}}** toma las líneas de una semana anterior, lo que de verdad hiciste en ella, o las sesiones y notas con fecha que intervals.icu planificó para ella, y las añade a la semana en pantalla. Pasa la semana en la parte superior de la hoja para añadirlas a otra semana, lo que copia las sesiones y notas con fecha de toda la semana de origen. Una sesión planificada se copia como la ves aquí, incluido lo cambiado u oculto en Veloq, con su deporte, nombre, tiempo, distancia y día. Sus pasos no se copian. Sin una cuenta de intervals.icu, la opción no se ofrece.

## Mover una semana

**{{label weekPlan.moveWeekTitle}}**, en el menú de arriba, mueve todo lo que escribiste en la semana en pantalla a la semana a la que pases, pero no las entradas a las que ya respondió una actividad.

## Mantener el plan al día con intervals.icu

Con una cuenta de intervals.icu, la página **{{label planReminder.pageTitle}}** de Ajustes tiene un grupo **{{label planExchange.group}}** con un interruptor, **{{label planExchange.switch}}**. Está desactivado hasta que lo actives, y tus propias entradas se quedan en Veloq mientras lo esté.

{{walk settings-plan-exchange}}

Al activarlo se abre una lista antes de enviar nada, encabezada **{{label planExchange.listTitle}}**. Cuenta las entradas que irán, y **{{label planExchange.all}}** marca o borra las que vienen. Cada entrada tiene su propia casilla. Dos tipos están plegados bajo una fila cada uno, y **{{label planExchange.show}}** los abre y **{{label planExchange.fold}}** los vuelve a cerrar:

- Las entradas pasadas, que empiezan sin marcar.
- Las entradas que cambiaron mientras el interruptor estaba desactivado, que empiezan sin marcar.

Si tienes actividades emparejadas anteriores a hoy, una fila más dice cuántas, y su casilla decide si esos emparejamientos también van. **{{label planExchange.continue}}** activa el interruptor con lo que está marcado, y **{{label planExchange.notNow}}** lo deja desactivado.

Lo que se envía es el día, el deporte, las palabras, el tiempo, la distancia, los pasos y la nota de cada entrada. Quien pueda ver ese calendario en intervals.icu los ve. Los objetivos, el tiempo libre y las entradas sin día nunca se envían. Una sesión que ya está en intervals.icu no se envía dos veces.

Necesita dos permisos en intervals.icu, pedidos juntos en una página: escritura de calendario y escritura de actividades. Sin escritura de calendario, el interruptor se queda desactivado y la página lo dice, y no se envía nada. Sin escritura de actividades, tus entradas siguen yendo, pero los emparejamientos se quedan en Veloq, y **{{label planExchange.allow}}** vuelve a pedir el permiso. Una clave de API personal ya tiene ambos.

Bajo el interruptor, una línea dice cómo está: cuándo envió por última vez, cuántas entradas esperan, o cuántas ya están en intervals.icu mientras está desactivado. Desactivar el interruptor detiene el envío y deja tal cual todo lo que ya está en intervals.icu.

### Cada entrada en la hoja del día

Abre un día y cada una de tus entradas tiene una línea que dice cómo está:

- **{{label planExchange.line.onIntervals}}**: enviada e igual en ambos lados.
- **{{label planExchange.line.waiting}}**: aún sin enviar.
- **{{label planExchange.line.changedHere}}**: cambiada en Veloq desde que se envió. **{{label planExchange.sendChange}}** la envía.
- **{{label planExchange.line.changedOnBothBare}}**: cambiada en ambos lados, con la versión del otro lado a la vista. **{{label planExchange.useTheirs}}** toma la versión de intervals.icu, y **{{label planExchange.keepMine}}** conserva la tuya y la envía.
- **{{label planExchange.line.removedThere}}**: quitada de intervals.icu. La entrada se queda en Veloq, y **{{label planExchange.sendAgain}}** la vuelve a poner allí.
- **{{label planExchange.line.refusedBare}}**: intervals.icu la rechazó, con su motivo cuando lo dio. **{{label planExchange.sendChange}}** lo intenta de nuevo.
- **{{label planExchange.line.stays}}**: no enviada, porque no estaba marcada, con el motivo cuando lo hay: una entrada pasada, una entrada sin día, un objetivo, un tiempo libre que sigue en curso, o una que solo está en Veloq.

Aquí no se envía nada por suposición. Una entrada solo va después de que activaste el interruptor y la marcaste, o la creaste después.

## Organizar la semana

**{{label plan.arrange.menu}}**, en el menú de arriba, convierte cada una de tus entradas en una fila que puedes reordenar. Arrastra su asa a otro día, manteniéndola cerca de la parte superior o inferior de la pantalla para desplazarte allí, o toca las flechas arriba y abajo para moverla un día cada vez. Con tamaños de texto grandes el asa desaparece y las flechas se quedan. Las entradas del calendario de una fuente no se mueven aquí.

**{{label plan.arrange.title}}** ocupa el lugar de la barra. No se escribe nada hasta **{{label common.done}}**, que envía la semana entera como un solo cambio con un solo Deshacer. **{{label common.cancel}}** y Atrás salen del modo, y preguntan primero cuando has movido algo. Si una entrada cambió o desapareció mientras organizabas, no se mueve nada y el mensaje la nombra.

## Asignar semanas pasadas

**{{label weekPlan.assignTitle}}** en el menú de la parte superior de la pantalla abre todas las sesiones y carreras pasadas a las que ninguna actividad responde, de cuatro semanas en cuatro. **{{label weekPlan.assignLoadMore}}** va más atrás.

Cuando se hizo exactamente una actividad del mismo deporte ese día y no hay otra entrada abierta de ese deporte en él, la fila la nombra. Todas las casillas empiezan vacías, y no se asigna nada hasta que la marcas y pulsas **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** marca las sugerencias y deja el resto. Una fila con varias actividades para elegir dice **{{label weekPlan.assignChoose}}** y abre la lista. Una entrada sin nada cerca se deja fuera.

Todo el lote es un solo cambio con un solo Deshacer. Si alguna entrada o actividad recibió respuesta mientras la página estaba abierta, no se asigna nada y la página dice cuál.

## La barra

Al pie de la pantalla, que se queda quieta al cambiar la semana:

- **{{label weekPlan.previousWeek}}** y **{{label weekPlan.nextWeek}}** pasan de semana en semana.
- **{{label weekPlan.thisWeek}}** salta de vuelta a la semana actual. Está atenuado cuando ya estás en ella.
- **{{label weekPlan.add}}** empieza una entrada nueva.

Tras un cambio, el menú de arriba ofrece un Deshacer para él, que lo devuelve a como estaba.

## Entrenamientos y planes guardados

**{{label planLibrary.title}}**, en el menú de arriba, guarda lo que piensas volver a usar. Tiene dos listas.

**{{label planLibrary.workouts}}** contiene todos los entrenamientos guardados, de resistencia y de fuerza juntos, con el que usaste por última vez arriba. Toca uno para abrir su constructor. Mantenlo pulsado para renombrarlo, duplicarlo o borrarlo. Cambiar un entrenamiento guardado nunca reescribe una semana: cada entrada tiene su propia copia. Cuando entradas próximas aún tienen el antiguo, Veloq ofrece actualizarlas, y deja en paz las pasadas y las que ya tienen respuesta.

**{{label planLibrary.addFromFile}}**, bajo los entrenamientos, lee un archivo de entrenamiento FIT, ZWO, MRC o ERG y lo muestra antes de escribir nada: la barra de pasos, el número de pasos, el deporte y cualquier cosa que el archivo dijera y que un entrenamiento de pasos no puede contener, como los mensajes en pantalla. Un archivo que no nombra ningún deporte te pide elegir carrera, bici o natación. Los objetivos de un archivo ZWO o MRC siguen siendo un porcentaje de tu FTP, y en un archivo ERG o en un FIT en vatios siguen siendo vatios. **{{label planLibrary.addToDay}}** lo pone en el día que elijas, y **{{label weekPlan.saveForReuse}}** lo guarda en tus entrenamientos guardados sin día. Cada uno es un solo cambio con su propio Deshacer. Una actividad grabada se envía a **{{label planLibrary.fileOpenImport}}**, y un archivo de fuerza a la importación de fuerza. Un archivo de más de 512 KB o con más pasos de los que cabe en un entrenamiento se rechaza con el motivo.

**{{label planLibrary.plans}}** contiene tus planes guardados. Para hacer uno, toca **{{label plan.weeks.select}}** en Semanas, marca las semanas y toca **{{label planLibrary.saveAsPlan}}**. Un plan toma lo que toma copiar una semana: sesiones y notas en un día. Las carreras, el tiempo libre, los objetivos, la nota de la semana, las actividades emparejadas, los vínculos y las repeticiones se dejan fuera. Cada entrenamiento entra entero, así que un plan se queda como lo guardaste pase lo que pase con el entrenamiento más tarde.

Un plan guardado se abre como sus semanas, "Semana 2 de 8", sin fechas. Edita una entrada con la misma hoja que cualquier otra entrada. Eso cambia solo el plan, nunca tu calendario.

**{{label planLibrary.beginPlan}}** pregunta una sola cosa: empezar un lunes, o terminar en una carrera que ya está en tu plan, así que una preparación de ocho semanas para una media maratón termina en la semana de la carrera. Lista cada semana que llena, lo que añade y lo que ya hay. Solo añade. Una entrada igual a otra que ya está en la semana se deja fuera, y si una semana quedaría demasiado llena no se escribe nada y se nombra la semana. El plan entero se retira con un solo Deshacer.

Borrar un plan guardado deja las entradas ya añadidas desde él. Veloq no trae planes propios.
