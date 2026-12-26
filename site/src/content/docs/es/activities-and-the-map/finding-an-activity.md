---
title: Encontrar una actividad
description: Buscar por nombre, filtrar por fecha, distancia, duración, desnivel, deporte y etiqueta, y qué hacer cuando nada coincide.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Toca el campo de búsqueda en la parte superior del feed: abre los filtros y admite un nombre. Ambos funcionan sobre toda la biblioteca de tu móvil, no solo sobre la parte por la que has desplazado.

{{walk tab-feed}}

## Búsqueda

El campo busca en el nombre de una actividad o en su deporte. Las mayúsculas, los acentos y los espacios sueltos no importan, así que escribir en mayúsculas sigue encontrando un nombre en minúsculas. El deporte también cuenta: buscar el tipo aguas abiertas encuentra las nadadas. Al enfocar el campo se abren los filtros. Al enviar un nombre se cierran y el nombre queda como un chip, y al cerrar la búsqueda se borra el nombre y se cierran.

## Filtros

El panel se queda fijo sobre la lista mientras está abierto.

{{walk feed-filter-panel}}

- **Chips de deporte**, como bici, carrera, agua, a pie y fuerza.
- **Cuatro botones**, Fecha, Distancia, Duración y Desnivel, de dos en dos en un móvil. Al pulsar uno aparece su barra debajo y se oculta cualquier otra, y al pulsarlo otra vez se oculta. Un botón con su filtro activo aparece resaltado. Cada barra tiene dos tiradores: déjalos los dos en sus extremos y no filtra nada. La barra de fecha trae atajos para los últimos 90 días, este año y el año pasado.
- **Desnivel** ofrece elegir entre Total y Por km (Por milla con unidades imperiales) sobre una sola barra. Total son los metros subidos en conjunto. Por km divide el desnivel entre la distancia en kilómetros, así que una actividad de menos de un kilómetro, o sin distancia o sin desnivel, no tiene cifra y queda fuera mientras el filtro esté activo. Se pueden activar los dos, y se combinan. El botón no aparece cuando ninguna actividad de la biblioteca tiene desnivel, y la búsqueda en tu cuenta de intervals.icu no se ofrece mientras haya un rango de desnivel activo.
- **Chips de etiqueta**, los más usados primero. Mira [editar una actividad](../editing-an-activity/) para saber de dónde salen las etiquetas.

Los filtros de distinto tipo se suman: una carrera, y de más de diez kilómetros, y del año pasado. Los chips del mismo tipo son alternativas: con dos deportes elegidos se muestra cualquiera de los dos.

Con el panel cerrado, cada filtro activo aparece como un chip que puedes quitar, con el recuento de lo que coincidió.

## No se encontró nada

El feed dice qué filtros estaba usando y ofrece **{{label common.clearFilters}}**.

## Cuando el móvil no la tiene

Si la lista se agota y has escrito un nombre o fijado un rango de fechas, aparece **{{label feed.remote.offer}}**. Consulta a intervals.icu, muestra lo que encuentra bajo un encabezado propio, y al tocar una se descarga y se abre. Esto necesita una cuenta de intervals.icu conectada. intervals.icu limita cuántas devuelve una búsqueda por nombre, y la app avisa cuando eso ocurre.

El mapa tiene sus propios filtros, descritos en [el mapa](../the-map/).
