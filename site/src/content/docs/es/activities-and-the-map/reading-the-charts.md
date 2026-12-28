---
title: Leer los gráficos
description: Un carril por flujo, el marcador que sigue tu dedo, la tabla de intervalos y las zonas.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

Los gráficos son la primera pestaña de una actividad. Cada flujo que tiene la actividad recibe un carril, y los carriles se apilan sobre un eje compartido para que puedas recorrer la página con la vista: la cuesta en el carril de elevación, la frecuencia cardíaca subiendo justo debajo.

## Carriles

Las fichas activan y desactivan los carriles:

| Ficha | Muestra |
|---|---|
| Power | vatios |
| HR | frecuencia cardíaca |
| Cad | cadencia, en pasos por minuto a pie |
| Speed | en todo deporte que no se lea como ritmo |
| Pace | en carrera y caminata, y en natación por 100 m o 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | ritmo ajustado por pendiente, de intervals.icu |
| Elev | altitud |
| Grade | pendiente suavizada |
| W'bal | balance de W', de intervals.icu |
| Temp | la temperatura del dispositivo |
| {{label chartTypes.airTemp}} | temperatura del aire |
| {{label chartTypes.feels}} | sensación térmica |
| {{label chartTypes.wind}} | velocidad del viento, con el punto cardinal del viento en el punto al que arrastras |
| {{label chartTypes.gust}} | velocidad de las rachas de viento |

Los cuatro carriles de clima son el clima que intervals.icu guarda para la actividad, así que una actividad sin clima no tiene esa ficha. Veloq no consulta ningún servicio de clima. El título de cada carril termina con su origen, para que la temperatura del dispositivo y la del clima no se confundan.

Una ficha solo aparece cuando la actividad tiene ese flujo, así que una natación no tiene ficha de Power, y nunca ves velocidad y ritmo a la vez. El ritmo ajustado por pendiente y el balance de W' vienen de intervals.icu, así que una actividad de un archivo, una grabación o un almacén de salud no tiene ninguno de los dos.

La primera vez ves la potencia en un deporte que la mide, el ritmo en una natación y la frecuencia cardíaca en el resto. Siempre queda al menos un carril activo, y lo que elijas se guarda para todas las actividades. La altura de un carril se reduce al añadir carriles para que quepan todos.

Cada carril dibuja su propia línea de promedio. La velocidad y el ritmo promedian la distancia sobre el tiempo en movimiento, y un tramo más lento que la velocidad de pausa automática del deporte cuenta como detenido: se deja fuera de la línea de ritmo y del promedio.

El eje horizontal puede ser distancia o tiempo.

## Seguir un punto

Pon un dedo sobre un gráfico y arrastra hacia los lados. Un marcador te sigue en el mapa. No hace falta mantener pulsado antes. Arrastrar hacia arriba o hacia abajo sigue desplazando la página. Un toque fija un punto.

Cuando una actividad larga tiene más muestras que píxeles el gráfico, cada píxel conserva su primer valor, el más bajo, el más alto y el último, así que el pico de un sprint no se suaviza hasta desaparecer.

El gráfico puede pasar a pantalla completa, lo que pone el teléfono en horizontal. **Mostrar datos** da el mismo gráfico como tabla, que es también lo que lee un lector de pantalla.

{{walk activity-charts}}

## Intervalos y vueltas

Bajo los carriles hay una tabla, con el encabezado Intervalos o Vueltas según lo que sean los elementos, con distancia, tiempo, velocidad o ritmo, frecuencia cardíaca y potencia de cada uno. Unas fichas encima dan la cuenta y el tiempo total por zona. Toca una fila y su tramo se marca en el mapa. Tócala otra vez para quitarlo. La tabla está abierta, no plegada.

## Zonas

Una fila muestra una vista previa del tiempo que pasaste en cada zona. Tócala para ver la página completa.

{{walk activity-zones}} De dónde salen los límites, y por qué una frecuencia cardíaca justo en un límite cuenta donde cuenta, está en [tiempo en zonas](../../maps-and-charts/advanced/time-in-zones/).
