---
title: Planificar tu entrenamiento
description: Planifica esta semana o cualquier otra, mira atrás, empareja lo que hiciste con lo que planificaste y recibe un recordatorio cada mañana. Sin cuenta de intervals.icu.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Un plan en Veloq es tuyo. Escríbelo en el teléfono, cámbialo cuando la semana se tuerza y pon lo que hiciste junto a lo que pensabas hacer. Todo funciona sin una cuenta de intervals.icu. Si tienes una, el plan también se puede mantener al día con ella, pero eso lo decides más adelante y está al final.

## Tu primera semana

Abre la pestaña Forma física y ve a la página Calendario. La tarjeta **{{label weekPlan.title}}** es la semana. Toca **{{label weekPlan.add}}** en un día, por ejemplo el martes, y escribe lo que planeas, como "Rodaje suave, 45 minutos". Con eso basta. El deporte, el tiempo y lo demás esperan bajo **{{label weekPlan.more}}** para cuando los quieras.

{{walk fitness-plan}}

La pantalla **{{label plan.title}}** es la misma semana a tamaño completo. Las dos maneras de entrar, las tres cifras de arriba y lo que significa cada fila están en [la pantalla Plan](../the-plan-screen/).

## Una semana normal

Casi todas las semanas son la anterior con cambios. **{{label weekPlan.copy}}** trae las líneas de una semana anterior, o lo que de verdad hiciste en ella. Mantén pulsada una entrada para moverla a mañana, a la semana siguiente o a cualquier día. Bajo **{{label weekPlan.more}}**, **{{label weekPlan.repeats}}** convierte una carrera o una sesión de natación en una serie que se repite cada semana o cada dos semanas.

El tiempo libre tiene su propio tipo de entrada, con un primer día y un último día, o sin último día mientras dure. Una semana también puede llevar una nota y objetivos de tiempo, distancia o carga. Un objetivo es una cifra que escribiste tú. Veloq no calcula nada para él ni rellena nada.

## Mirar atrás y mirar adelante

Se abre cualquier semana, pasada o por venir, sin límite de años. Avanza con **{{label weekPlan.previousWeek}}** y **{{label weekPlan.nextWeek}}**, o abre **{{label plan.weeks.switchWeeks}}** para ver las semanas como lista. Una semana del mes pasado o de hace años no cuesta más abrirla que esta.

En Semanas, **{{label plan.weeks.select}}** marca semanas para **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** o guardarlas como plan.

## Una carrera y las semanas hasta ella

**{{label weekPlan.addRace}}** pone una carrera en un día, con una letra según lo que te importa. Tócala para abrir su propia hoja, que cuenta los días que faltan. **{{label plan.race.weeksBefore}}** abre Semanas con la carrera al pie, así que la preparación queda encima.

## Entrenamientos y planes guardados

**{{label planLibrary.title}}**, en el menú de la parte superior de la pantalla Plan, guarda los entrenamientos que repites, como una serie de natación o un día de pierna, y los planes. Un plan es una tanda de semanas sin fechas. **{{label planLibrary.beginPlan}}** lo empieza un lunes, o lo termina en una carrera que ya está en tu plan, así que una preparación de ocho semanas acaba en la semana de la carrera. Usar un plan solo añade. Nunca cambia una semana que ya escribiste.

**{{label planLibrary.addFromFile}}** lee un archivo de entrenamiento FIT, ZWO, MRC o ERG y te lo enseña antes de escribir nada.

## Sacar el plan fuera

**{{label plan.share.title}}**, en el menú de arriba, escribe los días que elijas como archivo de calendario o como hoja de cálculo. Las entradas sin día solo van en la hoja de cálculo.

## Emparejar lo que hiciste

Veloq nunca elige la actividad de una entrada. Una actividad responde a una entrada solo cuando tú lo dices, o cuando empezaste la grabación desde esa entrada. Nada se empareja solo por el día o el deporte.

Puedes decirlo en cuatro sitios:

- Desde una entrada: abre su día y elige **{{label weekPlan.chooseActivity}}**.
- Desde una actividad: su menú tiene **{{label weekPlan.planRow}}**, donde la añades a una entrada, cambias su entrada o empiezas una entrada nueva a partir de ella.
- Después de una grabación: el resumen tiene una fila **{{label recording.plan.row}}**.
- Muchas a la vez: **{{label weekPlan.assignTitle}}**, en el menú de la parte superior de la pantalla Plan, lista las sesiones y carreras pasadas a las que nada responde. Si ese día hiciste una actividad del mismo deporte, la fila la nombra, pero todas las casillas empiezan vacías. Marca lo que esté bien y pulsa **{{label weekPlan.assignButton}}**. El lote es un solo cambio con un solo Deshacer.

Una entrada pasada a la que nada responde muestra un guion bajo hecho. Nunca se llama perdida.

## El recordatorio de la mañana

En la página **{{label planReminder.pageTitle}}** de Ajustes, **{{label planReminder.switch}}** está desactivado hasta que lo actives. Una vez activado, nombra las sesiones y carreras planificadas para el día. Un día sin nada planificado no recibe recordatorio.

El teléfono guarda los recordatorios de los próximos 14 días. Si no abres Veloq durante 14 días, se detienen hasta que lo vuelvas a abrir. La página lo dice bajo el interruptor. Los recordatorios van por un solo canal, **{{label planReminder.channelName}}**, así que su sonido y su ajuste de pantalla de bloqueo los cambias tú en los ajustes del propio teléfono.

{{walk settings-plan-exchange}}

## En la pantalla de inicio

El widget Plan muestra hoy y, en un widget mediano, los dos días siguientes. Toca una fila y Plan se abre en ese día. Cómo configurarlo está en [widgets y atajos](../../recording/widgets-and-shortcuts/).

## Con intervals.icu

Con una cuenta de intervals.icu, los entrenamientos de tu calendario se dibujan en la misma semana que los tuyos. Puedes mover o cambiar uno solo en Veloq. Mantener tus propias entradas al día con intervals.icu es un interruptor en la página **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, desactivado hasta que lo actives. Ambas cosas están en [la pantalla Plan](../the-plan-screen/) y en [intercambiar planes](../../sources/exchanging-plans/).

Sin cuenta, el plan es exactamente igual, salvo que no hay entrenamientos recibidos que dibujar.
