---
title: Un primer vistazo
description: Las cinco pestañas, qué hay en cada una y dónde están los ajustes.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Hayas entrado por donde hayas entrado, llegas a las mismas cinco pestañas de abajo. Esto es lo que hay en cada una. Nada de esto necesita guía turístico, pero te ahorra unos cuantos toques.

## {{label navigation.feed}}

{{walk tab-feed}}

Tus actividades, lo más nuevo primero, cada una como una tarjeta con su mapa, distancia, tiempo y una barra que muestra cuánto tiempo pasaste en cada zona. Tira hacia abajo para sincronizar, escribe en el campo de búsqueda para encontrar una por su nombre y abre los filtros para acotar por fecha, distancia, duración, deporte o etiqueta. Toca una tarjeta para abrir la actividad. Mantenla pulsada para ver un menú.

## {{label navigation.map}}

{{walk tab-map}}

Todas las actividades en un solo mapa. Los puntos se agrupan cuando están cerca, y los recorridos se dibujan al acercar. En el mapa vive el mapa de calor, y aquí aparecen las secciones cuando Veloq encuentra alguna. Mira [mapas y gráficos](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Cuatro páginas entre las que deslizas: **Fitness** (fitness y fatiga a lo largo del tiempo), **Calendar**, **Performance** (tus mejores esfuerzos en cada duración) y **Trends**. Mira [la ciencia del fitness](../../fitness/). Una biblioteca sin cuenta de intervals.icu ni fuente de bienestar se abre en **Calendar**, que no necesita ninguna.

## {{label navigation.insights}}

{{walk tab-insights}}

Una lista corta de cosas que vale la pena saber, elegidas por reglas que corren en tu teléfono: un récord nuevo en una sección, un hito de forma, esta semana frente a la pasada. También hay listas de tus rutas y secciones. Mira [rutas y secciones](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Las filas se agrupan por propósito: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** y **{{label settings.groupKeeps}}**, que guarda rutas y secciones, copias de seguridad, computadoras vinculadas e importación. Tu cuenta es la fila de arriba. Cerca del final, **{{label settings.appTour}}** repite un recorrido corto por la app, y **{{label settings.releaseNotes}}** muestra qué cambió.

## Adónde ir desde aquí

- Elige una sección que recorras seguido, en bici o corriendo, y abre su página.
- Activa [la copia de seguridad](../../data/) antes de necesitarla.
- Vuelve a las [formas de entrar](../ways-in/) cuando quieras añadir una fuente.
