---
title: Forma física en cinco minutos
description: La pestaña Forma física, sus cuatro páginas y la idea que explica de quién es el número que estás mirando.
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

La pestaña **{{label navigation.fitness}}** es donde viven los números sobre _ti_, en contraste con los números de una actividad. Qué tan en forma estás, qué tan cansado, cómo se comparan tus mejores esfuerzos, cuáles son tus umbrales.

{{walk tab-fitness}}

## Cuatro páginas

Desliza hacia los lados, o toca el nombre de arriba.

- **{{label fitnessScreen.places.fitness}}** contiene el gráfico de {{label fitnessScreen.fitnessAndFatigue}} y tus tendencias de bienestar. [Forma física, fatiga y forma](../fitness-fatigue-and-form/) explica cómo leerlo.
- **{{label fitnessScreen.places.calendar}}** es tu propio plan para la semana, la tarjeta de la semana y un año de días coloreados según cuánto te moviste. [La pantalla Plan](../the-plan-screen/) cubre el plan.
- **{{label fitnessScreen.places.performance}}** es tu curva de potencia o de ritmo. [Curvas y mejores esfuerzos](../curves-and-best-efforts/) lo cubre.
- **{{label fitnessScreen.places.trends}}** es lo que has estado haciendo: tu {{label fitnessScreen.volume}} en el rango, las zonas de entrenamiento y este año frente al anterior.

Sin intervals.icu ni fuente de bienestar no hay forma física que mostrar, así que la pestaña se abre en **{{label fitnessScreen.places.calendar}}**, que tiene tus propios totales.

Un selector de rango (de una semana a un año) fija el periodo de Forma, Rendimiento y Tendencias a la vez. En la página Forma, el selector está sobre una franja de los días del año, un bloque por día, sombreado según cuánto te moviste, con el rango elegido teñido detrás. Pulsa o arrastra sobre la franja para elegir un día: los gráficos de forma y bienestar leen ese día, y **{{label fitnessScreen.clearDay}}** los devuelve a como estaban. La página Calendario tiene fijados el mismo selector y la misma franja, así que un día elegido en cualquiera de las dos páginas es el que muestran ambas. Su tarjeta de la semana tiene un selector propio de semana, mes y más. Rendimiento tiene una fila de tres iconos de deporte (ciclismo, carrera y natación) y nombra el que eliges. Hasta que elijas uno, Veloq toma el que más has hecho últimamente de los tres, o puedes fijar **{{label settings.primarySport}}** en Ajustes. Tendencias tiene un icono por cada tipo de deporte que has hecho. Toca los que quieras, o ninguno para contar todo. Elegir ciclismo, carrera o natación ahí lleva Rendimiento a la misma curva. Un deporte sin curva, como una sesión de gimnasio, deja Rendimiento donde estaba.

La tarjeta **{{label fitnessScreen.volume}}** dibuja una barra por día para una semana o un mes, y una barra por semana, de lunes a domingo, para algo más largo. Cada barra se apila por deporte con el color de ese deporte, así que una semana de bici y carrera seguidas muestra ambos. Elige un deporte en la fila de arriba y solo quedan sus barras, con la escala redibujada. Las dos cifras sobre las barras son el promedio por día o por semana y el total del rango. El promedio cuenta solo las barras que ya terminaron, así que la que sigue en curso se dibuja con contorno y se deja fuera. Toca o arrastra sobre una barra para poner sus fechas y cifras en los mismos dos sitios. **{{label stats.hours}}**, **{{label activity.distance}}** o **{{label metrics.load}}** es una sola elección para la página, y la comparación de años la sigue. La fuerza no tiene distancia, así que ese emparejamiento da un gráfico vacío que lo dice.

## Tu plan de la semana

La página **{{label fitnessScreen.places.calendar}}** contiene la tarjeta **{{label weekPlan.title}}**, debajo de la tarjeta de la semana hasta que las reordenes. Es el plan que escribes para la semana, en ocho filas: de lunes a domingo, y luego **{{label weekPlan.anyDay}}**. Cada fila tiene una línea de alto, vacía o llena, así que la tarjeta nunca cambia de altura cuando llegan datos. Contiene el plan y nada más. Lo que hiciste está en la tarjeta de la semana de abajo y en la página Forma. Planificar con antelación, volver atrás y asignar lo que hiciste están en [planificar tu entrenamiento](../planning/).

{{walk fitness-calendar}}

- Toca una fila con una entrada para abrir su día.
- Toca una fila vacía para añadir una entrada a ese día.
- Usa las flechas de arriba para pasar a otra semana.
- **{{label plan.open}}**, al pie, abre la [pantalla Plan](../the-plan-screen/) en la semana que muestra la tarjeta, con lo que planificaste junto a lo que hiciste.

El plan se guarda en tu teléfono y en su copia de seguridad. Funciona sin cuenta de intervals.icu, y una biblioteca de Veloq con solo archivos, Garmin o una fuente de salud tiene uno igual.

Tira hacia abajo para pedir una sincronización.

## La idea esencial: de quién es el número

La carga, la forma física, la fatiga y la forma son de intervals.icu. Veloq las muestra tal como las sirve intervals.icu y no calcula ninguna por su cuenta:

- **Solo intervals.icu.** Todas las cifras son de intervals.icu.
- **intervals.icu más otras fuentes** (archivos, Garmin, las grabaciones del propio teléfono). La forma física, la fatiga y la forma son los días de intervals.icu. Una actividad que intervals.icu no tiene no lleva carga y no suma nada a ellas.
- **Sin intervals.icu.** No hay carga, forma física, fatiga ni forma. Los totales, el calendario, las curvas, los mejores esfuerzos y el bienestar siguen estando.

[De quién es el número](../whose-number-it-is/) da el detalle, y la lista corta de lo que no tienes sin intervals.icu.

## Dos cosas que conviene hacer primero

1. Abre el botón **{{label fitnessScreen.understandingMetrics}}** del gráfico. Dice qué son las cifras y de dónde vienen.
2. Revisa tus umbrales. Vienen de tus fuentes, y tus zonas y el tiempo en cada una los siguen. [Umbrales y perfil](../thresholds-and-profile/) dice de dónde viene cada uno.

## El detalle

Cuando quieras el método detrás de un número, las [páginas avanzadas](../#the-detail) dan la aritmética.
