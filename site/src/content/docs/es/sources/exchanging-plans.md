---
title: Intercambiar planes con intervals.icu
description: Qué recibe Veloq de tu calendario de intervals.icu, qué puedes cambiar allí, qué se envía, qué se queda en Veloq y qué se pierde.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Una cuenta de intervals.icu tiene un calendario. Veloq lo lee entero, lo guarda en el teléfono y lo muestra junto a tu propio plan. Enviar tus propias entradas a ese calendario es un paso aparte, está desactivado, y nada sale del teléfono hacia el calendario hasta que lo actives.

## Qué se recibe

Se recibe cada evento del calendario, de todo tipo, y se guarda entero. Una sincronización normal lee {{fact sync.calendarDaysBack}} días hacia atrás y {{fact sync.calendarDaysOn}} días hacia delante completos. Una vez al día también lee un índice de todo el calendario, así que se guarda un evento de cualquier año. Un evento que ya no está en intervals.icu deja de dibujarse en los días por venir, y Veloq conserva su contenido. En un día pasado con una actividad se sigue dibujando, marcado **{{label activity.places.status.goneUndated}}**.

Recibir es igual con el interruptor activado o desactivado, y no escribe nada en intervals.icu.

## En qué se convierte cada tipo

| En intervals.icu | En Veloq | Se cambia aquí | Se envía desde Veloq |
|---|---|---|---|
| Entrenamiento | Sesión | Sí | Sí |
| Carrera A, B o C | Carrera, con su letra | Sí, también la letra | Sí |
| Nota | Nota en sus días, o la nota de la semana | Palabras y días | Sí |
| Vacaciones | Tiempo libre a lo largo de sus días | Palabras y días | Sí |
| Enfermedad, lesión | Marcado como enfermo o lesionado, bloqueado | No | Nunca |
| Objetivo | Junto a planificado y hecho | No | Nunca |
| Inicio de temporada, plan | Marcador, y el nombre del plan en sus semanas | No | Nunca |
| Ajustes de forma física y umbrales | Una línea en el día | No | Nunca |
| Cualquier otro tipo | Su nombre y sus días | No | Nunca |

Un tipo marcado "Nunca" se guarda tal como llegó y ningún envío lo altera. Lo que Veloq no conoce se guarda y no se muestra.

## Qué puedes cambiar en un evento recibido

En un evento recibido, **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** y **{{label weekPlan.standInHide}}** cambian solo Veloq. El original se conserva, y **{{label weekPlan.standInOriginal}}** lo devuelve. Estas decisiones se guardan en el teléfono y van en tus copias de seguridad.

Con el interruptor activado, un cambio en un evento recibido también puede ir a intervals.icu. Solo se envían los campos que cambiaste, y solo donde intervals.icu te deja cambiarlos:

| Evento | Mover | Nombre | Palabras, pasos, tiempo | Borrar |
|---|---|---|---|---|
| Hecho por Veloq | Sí | Sí | Sí | Sí |
| Tuyo, hecho en intervals.icu | Sí | Sí | Sí | Pregunta antes |
| Hecho por otra persona, sin bloquear | Sí | Pregunta antes | Pregunta antes | Pregunta antes |
| Bloqueado allí | No | No | No | No |
| Objetivos, temporada, plan, ajustes, enfermedad o lesión | No | No | No | No |

Donde un envío no está permitido, el cambio se queda en Veloq y la hoja del día dice por qué, por ejemplo **{{label planExchange.line.locked}}**.

Borrar un evento recibido en intervals.icu pregunta antes y avisa de que allí no se puede recuperar. El borrado se envía {{fact plan.exchangeUndoSeconds}} segundos después del toque, así que Deshacer está disponible hasta entonces. Si se usa Deshacer después de que se enviara, la entrada vuelve a Veloq y va otra vez a intervals.icu como un evento nuevo.

## Qué se queda en Veloq

- Una entrada que marcas como solo de Veloq.
- Un objetivo, y un tiempo libre que aún no tiene final.
- Una entrada sin día.
- Una entrada pasada que no estaba marcada cuando se activó el interruptor.
- Cualquier cosa que cambiaste en Veloq con el interruptor desactivado, hasta que la marques o la envíes desde su hoja del día.
- Un cambio en un evento recibido, o un emparejamiento, que intervals.icu no acepta.

## Activarlo

El interruptor es **{{label planExchange.switch}}**, en el grupo **{{label planExchange.group}}** de **{{label planReminder.pageTitle}}**, y solo aparece con una cuenta de intervals.icu.

{{walk settings-plan-exchange}}

Al activarlo se abre una lista encabezada **{{label planExchange.listTitle}}**. Contiene cada entrada que aún no tiene evento en intervals.icu, cada una con su casilla. Las entradas pasadas, las que cambiaron con el interruptor desactivado y los emparejamientos anteriores a hoy van plegados bajo una fila cada uno, sin marcar. Una entrada que ya está en intervals.icu, como tras una restauración, se une a su evento y se compara, y se cuenta en una línea.

Lo que se envía de cada entrada es el día, el deporte, las palabras, el tiempo, la distancia, los pasos y la nota. Quien pueda ver ese calendario en intervals.icu los ve. Van como mucho {{fact plan.exchangeDayLimit}} entradas a un mismo día. Las que pasan de ahí se rechazan, con el motivo en la entrada.

### Los dos permisos

**{{label planExchange.continue}}** abre una página de intervals.icu que pide dos permisos juntos.

| Permiso | Para qué sirve | Si se rechaza |
|---|---|---|
| Escritura de calendario | Enviar tus entradas y tus cambios | El interruptor se queda desactivado, con una línea que dice por qué. No se envía nada |
| Escritura de actividades | Enviar emparejamientos, qué actividad respondió a qué entrada | Las entradas siguen yendo. Los emparejamientos se quedan en Veloq, y **{{label planExchange.allow}}** vuelve a pedirlo |

Iniciar sesión pide solo acceso de lectura. Una clave de API personal ya tiene ambos permisos y no muestra ninguna página. Un inicio de sesión nunca pide menos de lo que el teléfono ya tiene.

## Emparejamientos

Un emparejamiento es tu propia afirmación de que una actividad respondió a una entrada. Se envía solo cuando la entrada está en intervals.icu y la actividad también. Un emparejamiento hecho antes del interruptor, o restaurado, se envía solo si lo marcaste en la lista. Uno que intervals.icu ya tiene puesto de otra forma nunca se sustituye. Un emparejamiento que quitas en Veloq no se quita en intervals.icu, y sigue quitado en Veloq.

## Cuando cambian los dos lados

- Los campos distintos se combinan. Un cambio en intervals.icu a un campo que no tocaste se trae, y tus campos cambiados se envían.
- Una entrada pasada, emparejada o bloqueada nunca la cambia una pasada. Su hoja del día dice que cambió en intervals.icu y ofrece **{{label planExchange.useTheirs}}**.
- Cuando los dos lados cambiaron el mismo campo, Veloq envía el tuyo y guarda el suyo. La hoja del día muestra los dos, y **{{label planExchange.useTheirs}}** o **{{label planExchange.keepMine}}** decide.
- Unas palabras que no se pueden volver a separar en una nota y unos pasos byte a byte nunca se reconstruyen. Se guardan enteras.
- Donde intervals.icu calcula un campo por su cuenta, como un tiempo a partir de pasos por tiempo, Veloq no envía el campo y no lo vuelve a traer.

## Cuando un evento ya no está en intervals.icu

Una entrada cuyo evento se borró allí conserva su sitio en Veloq y dice **{{label planExchange.line.removedThere}}**. No se vuelve a enviar a menos que elijas **{{label planExchange.sendAgain}}**. Si en una pasada faltan más de {{fact plan.exchangeBrake}} eventos, la pasada se detiene para ellos. No se aplica nada, y un aviso en el panel de notificaciones pregunta. Un borrado que hiciste tú se cuenta aparte y nunca se detiene.

## Desactivarlo

Desactivar el interruptor detiene todos los envíos. Veloq pregunta qué hacer con lo que envió:

- **Dejarlos allí.** Los eventos se quedan en intervals.icu. Cada vínculo queda en reposo, así que al volver a activar el interruptor se unen y se comparan, y no se envía nada dos veces.
- **Quitar los que añadió Veloq.** Veloq borra esos eventos por id y nada más, y luego se desactiva. Los eventos hechos en otro sitio nunca se tocan. La línea de estado cuenta lo que queda por quitar. Cada entrada se queda en Veloq en los dos casos.

## Después de una restauración

El interruptor está desactivado después de una restauración, en una biblioteca nueva y con otra cuenta. Nombra la cuenta a la que envía, y una copia de seguridad no es una cuenta. Los vínculos vuelven sin confirmar y sin preguntar, así que la primera pasada tras una restauración no envía nada y no cambia ningún evento. Vuelve a activar el interruptor para elegir qué va.

## Qué se pierde

| Entrada | En intervals.icu |
|---|---|
| Pasos con un objetivo de frecuencia cardiaca en pulsaciones por minuto | Un porcentaje de la frecuencia cardiaca umbral donde haya una guardada, si no el paso va sin su objetivo |
| Un objetivo en unidades que intervals.icu no lee | El paso va sin él |
| Un paso que espera una pulsación | Palabras |
| Un entrenamiento de fuerza | Sus series como palabras. En Veloq siguen siendo series |
| El tiempo objetivo de una carrera | Una línea en la descripción |
| Un tiempo escrito junto a pasos por tiempo, o una distancia junto a pasos por tiempo | No se envía. intervals.icu lo calcula a partir de los pasos |
| Una línea de nota que se lee como un paso | Se envía con una viñeta, así que sigue siendo palabras |

En Veloq no se pierde nada. La entrada conserva todos sus campos, y su hoja del día nombra lo que no pasó al otro lado.

## Lo único que se envía con el interruptor desactivado

Una grabación iniciada desde un entrenamiento recibido envía el número de ese entrenamiento con su subida, para que intervals.icu pueda emparejar los dos. Es la única escritura, no necesita ningún permiso nuevo, y era igual en la 0.4.1.

La [política de privacidad](/privacy/) dice lo mismo sobre lo que sale del teléfono. Para las propias entradas, consulta [la pantalla Plan](../../fitness/the-plan-screen/).
