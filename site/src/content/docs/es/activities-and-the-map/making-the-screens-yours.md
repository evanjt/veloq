---
title: Haz tuyas las pantallas
description: Qué bloques muestra cada pantalla, en qué orden y cómo cambiarlo.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

No todo el mundo quiere la misma pantalla. Quien nada no tiene uso para un carril de potencia, y quien corre no necesita la cadencia en cada tarjeta del feed. La mayoría de las pantallas te dejan elegir qué muestran.

## Editar pantallas

Abre Ajustes y luego **{{label layout.editScreens}}**. Elige una pantalla, activa o desactiva sus bloques y súbelos o bájalos. **{{label common.done}}** guarda, **{{label common.cancel}}** lo deja como estaba y **{{label layout.reset}}** lo devuelve al original.

{{walk settings-edit-screens}}

{{walk tab-settings}}

También puedes llegar desde la propia pantalla: el menú de mantener pulsada la tarjeta del feed, una nota al pie de los gráficos que dice cuántos bloques están ocultos, y las pantallas de sección, ruta, forma física y actividad tienen cada una un acceso, el de la actividad en el menú de su cabecera.

Lo que se puede editar:

- Páginas de **sección** y de **ruta**: sus bloques. El bloque de rendimiento de una sección siempre se muestra.
- **Forma física**: sus bloques.
- **Actividad**: los gráficos siempre se muestran. Las zonas y las tarjetas de datos se pueden activar o desactivar, pero su orden no cambia. Trece carriles de gráfico están apagados hasta que los elijas, y su orden sí cambia.
- **Tarjeta del feed**: distancia, duración y desnivel. La duración siempre se muestra.
- **Insights**: qué categorías aparecen. Se pueden ocultar pero no reordenar.

Una categoría que lleva un deporte (récords, tendencias, rutas, tendencias de eficiencia, récords desactualizados y cambios de sección) abre una página con una sección de Deportes. Tiene un interruptor por cada familia de deportes de tu biblioteca, todos encendidos al principio. Apagar una familia quita sus filas de esa categoría y del widget de Insights. Una biblioteca con una sola familia no muestra interruptores.

## La tarjeta de resumen

La tarjeta en lo alto del feed tiene su propia página, **{{label settings.summaryCard}}**: si mostrarla, si mostrar su gráfico de línea y qué cifras lleva. Mira [el feed](../the-feed/).
