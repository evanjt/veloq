---
title: El reloj Garmin
description: Poner la pantalla de Veloq en un reloj Garmin, el plan que guarda el reloj, seguir un entrenamiento paso a paso y qué puede hacer un iPhone en su lugar.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Un reloj Garmin puede seguir tu plan con Veloq. La pantalla de Veloq es un campo de datos en las propias pantallas de actividad del reloj, así que Garmin graba la actividad como siempre. Lo que pone Veloq es el plan, los pasos y las secciones en la pantalla. El vínculo necesita un teléfono Android. Si tienes un iPhone, salta a [En un iPhone](#on-an-iphone).

La parte de levantamientos del reloj, con sus series y su descanso, está en [Entrenamientos de fuerza](../strength-workouts/). Aquí no se repite.

## Añadir la pantalla

Veloq no puede añadir la pantalla al reloj ni iniciar una actividad en él. Solo el reloj puede. Instala el campo desde Garmin Connect. Un reloj guarda pantallas de datos para cada actividad, así que añade la pantalla de Veloq una vez por cada deporte en el que la quieras:

1. En el reloj, abre la actividad (Fuerza, Correr o Bici) y sus ajustes.
2. Elige Pantallas de datos y añade una pantalla.
3. Pon uno de sus campos en el campo de Veloq.
4. Inicia la actividad y desplázate hasta esa pantalla. Dice Veloq y luego tu plan.

Hazlo para Fuerza, luego Correr y luego Bici. Los nombres de los menús cambian un poco de un modelo a otro, así que compruébalos con el manual de tu reloj. Abre **{{label remoteLink.title}}** y luego **{{label garminWatch.title}}**, y un deporte aparece como configurado en cuanto su pantalla ha saludado.

{{walk settings-linked-devices}}

## Qué guarda el reloj

El reloj guarda las sesiones y carreras abiertas de los próximos {{fact recording.watchPlanDays}} días, hoy incluido, hasta {{fact recording.watchPlanEntries}} entradas. Las entradas con fecha van primero y las de cualquier día al final. Las notas y el tiempo libre nunca van.

El reloj lleva su propia fecha. Sin el teléfono cerca, las entradas de mañana pasan igualmente a ser las de hoy cuando cambia el día, así que la lista está bien por la mañana.

El plan va al reloj solo con **{{label garminWatch.watchPlan.switch}}** activado. La página muestra lo que confirmó el reloj y si espera una versión más nueva. Desactiva el interruptor y el reloj suelta lo que guardaba.

## Seguir una entrada

Abre una actividad en el reloj, luego su menú, y elige **Plan**. La lista tiene las entradas del deporte de esa actividad, las de hoy primero. Elige una y la pantalla sigue sus pasos.

- Un paso por tiempo corre con el cronómetro de la actividad, y un paso por distancia con la distancia. Un paso sin ninguno de los dos te espera.
- LAP pasa al paso siguiente. En un paso que espera, LAP es lo que lo termina.
- Pausa la actividad y el reloj del paso se para con ella. La pantalla dice En pausa.
- El menú puede saltar un paso, volver uno atrás o dejar de seguir.

La actividad la graba Garmin. Veloq no.

## Cuando vuelve la actividad

El reloj escribe en la actividad la entrada que seguiste. Cuando la actividad llega a Veloq se une a esa entrada, y la entrada aparece como hecha. Si la entrada no se encuentra, o coinciden dos, no se une nada y la actividad queda sin emparejar. Dásela tú a una entrada, como describe [Entrenamientos planificados](../planned-workouts/).

## Elegir las secciones

**{{label garminWatch.sections.listTitle}}** en la página **{{label garminWatch.title}}** lista las secciones que guarda el reloj, cada una con su mejor tiempo. Una fila dice cuándo espera un mejor tiempo más reciente para ir al reloj. Cada fila tiene **{{label garminWatch.sections.alwaysInclude}}** y **{{label garminWatch.sections.leaveOut}}**. Una sección que incluyes siempre se envía primero. Una sección que dejas fuera no se envía nunca. Toca la elección otra vez para devolver la sección a Veloq. Tus elecciones se guardan en una copia y se borran al cerrar sesión.

## Ajustes

Tres ajustes están en la página **{{label garminWatch.title}}**, bajo **{{label garminWatch.settings.title}}**. El reloj muestra **{{label garminWatch.settings.waiting}}** hasta que confirma cada uno.

- **{{label garminWatch.settings.show_sections}}** activa o desactiva las secciones en las carreras.
- **{{label garminWatch.settings.buzz_finish}}** hace vibrar el reloj en una meta.
- **{{label garminWatch.settings.buzz_rest}}** hace vibrar el reloj cuando termina un descanso.

Otros dos ajustes están en otro sitio.

- **{{label garminWatch.watchPlan.switch}}** está en la página **{{label garminWatch.title}}**, y envía el plan al reloj.
- **{{label planReminder.vibrateSwitch}}** está en la página **{{label planReminder.pageTitle}}**. Hace vibrar el reloj en cada paso, y también el teléfono.

## Mantenerlo al día

**{{label garminWatch.watchPlan.updates}}.** Así funciona hoy: el reloj oye al teléfono cuando hay una actividad abierta. Veloq no promete que se actualice una pantalla del reloj que se dejó cerrada.

<a id="on-an-iphone"></a>

## En un iPhone

El plan no va a la pantalla de Veloq en el reloj, que necesita un teléfono Android. Con el intercambio activado, intervals.icu puede enviar entrenamientos a un reloj que admita. Eso se configura en intervals.icu. La página **{{label planReminder.pageTitle}}** lo dice, y tiene el interruptor del intercambio.

{{walk settings-plan-exchange}}
