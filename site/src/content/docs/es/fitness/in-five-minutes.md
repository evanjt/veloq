---
title: Forma física en cinco minutos
description: La pestaña Forma física, sus cuatro páginas y la idea que explica de quién es el número que estás mirando.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

La pestaña **{{label navigation.fitness}}** es donde viven los números sobre *ti*, en contraste con los números de una actividad. Qué tan en forma estás, qué tan cansado, cómo se comparan tus mejores esfuerzos, cuáles son tus umbrales.

{{walk tab-fitness}}

## Cuatro páginas

Desliza hacia los lados, o toca el nombre de arriba.

- **{{label fitnessScreen.places.fitness}}** contiene el gráfico de {{label fitnessScreen.fitnessAndFatigue}} y tus tendencias de bienestar. [Forma física, fatiga y forma](../fitness-fatigue-and-form/) explica cómo leerlo.
- **{{label fitnessScreen.places.calendar}}** es la tarjeta de la semana, un año de días coloreados según cuánto te moviste, y este año frente al anterior.
- **{{label fitnessScreen.places.performance}}** es tu curva de potencia o de ritmo. [Curvas y mejores esfuerzos](../curves-and-best-efforts/) lo cubre.
- **{{label fitnessScreen.places.trends}}** son las zonas de entrenamiento, el FTP estimado, el umbral y el desacople aeróbico.

Un selector de rango (de una semana a un año) fija el periodo de Forma, Rendimiento y Tendencias a la vez. En la página Forma, el selector está sobre una franja de los días del año, un bloque por día, sombreado según cuánto te moviste, con el rango elegido teñido detrás. Pulsa o arrastra sobre la franja para elegir un día: los gráficos de forma y bienestar leen ese día, y **{{label fitnessScreen.clearDay}}** los devuelve a como estaban. La página Calendario no tiene selector, y su tarjeta de la semana tiene el suyo de semana, mes y más. Las fichas de deporte (ciclismo, carrera, natación) aparecen en Rendimiento y Tendencias. Hasta que elijas una, Veloq toma el que más has hecho últimamente de los tres, o puedes fijar **{{label settings.primarySport}}** en Ajustes.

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
