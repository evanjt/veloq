---
title: El mapa
description: Todas las actividades en un solo mapa, sus filtros y capas, qué hace un toque y qué pasa bajo un punto.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

La pestaña **{{label navigation.map}}** muestra todas tus actividades en un solo mapa.

{{walk tab-map}}

## Qué ves

Cada actividad es un punto del color de su deporte, así que una vuelta a pie y una vuelta en bici se ven distintas. Los puntos cercanos se agrupan en uno con un conteo. Un punto se desvanece con la edad, desde el color pleno si es reciente hasta alrededor de un tercio si tiene un año o más. Acerca el zoom hasta más o menos el ancho de una ciudad y se dibujan los recorridos. El mapa se abre en todo el tiempo y donde lo dejaste.

## Filtros

La hoja de abajo tiene dos alturas. Bajada, muestra fichas de deporte con conteos, el periodo y una línea de conteo. Subida, con **{{label mapScreen.showFilters}}**, añade una búsqueda por nombre y deslizadores de fecha, distancia, duración y desnivel. Un deslizador mueve el filtro cuando sueltas el control. **{{label mapScreen.applyFilterToHeatmap}}** define si el filtro también acota el mapa de calor. Activado, el mapa de calor muestra solo las actividades que el filtro conserva. Desactivado, el mapa de calor muestra toda la biblioteca mientras los puntos y recorridos siguen el filtro. El interruptor aparece atenuado, con el motivo, mientras el mapa de calor está desactivado en Ajustes u oculto en **{{label maps.layers}}**.

Con la coincidencia de rutas activada y una ruta o sección en la biblioteca, la fila del periodo termina con **{{label settings.routesAndSections}}**, que abre la lista de Rutas.

- **Periodo:** todo el tiempo, este año, seis meses, tres meses, un mes, una semana.
- **Fecha:** un rango de días a medida, que el botón de periodo pasa a nombrar. Elegir un periodo otra vez lo reemplaza.
- **Distancia y duración:** un extremo bajo y uno alto, que abarcan lo más corto y lo más largo de los deportes elegidos. La distancia va en millas con unidades imperiales.
- **Desnivel:** el botón Desnivel ofrece Total y Por km (Por milla con unidades imperiales) sobre una sola barra, como el feed, y los dos se combinan. Una actividad sin desnivel, o de menos de un kilómetro para Por km, queda fuera mientras la barra esté fijada. La hoja bajada nombra un desnivel fijado y lo borra junto con los demás filtros ocultos. El botón no aparece si ninguna actividad tiene desnivel.
- **Nombre:** como máximo cinco resultados. Elige uno y el mapa se mueve hasta él y abre su ventana.

La línea de conteo se lee como "40 actividades · 38 en el mapa". Tócala para ver cuántas no tienen GPS y cuántas se siguen descargando. <!-- figure: an example of the count line, not a stored figure -->

## Capas

**{{label maps.layers}}** se abre con Claro, Oscuro y Satélite lado a lado, y un toque fija el estilo de mapa que quieres. Satélite aparece en gris sin conexión. Debajo activa o desactiva el terreno 3D, Actividades, Secciones, Mapa de calor y Rutas, cada una con una leyenda de lo que significan sus colores. También contiene **{{label maps.fitAll}}**. Las rutas empiezan desactivadas. Las actividades, el mapa de calor y las rutas se recuerdan entre visitas. Las secciones y el 3D no.

{{walk map-layers}}

Las secciones se activan solas cuando acercas mucho el zoom y se desactivan cuando lo alejas, hasta que las cambies tú. Necesitan la coincidencia de rutas activada.

Los otros botones redondos saltan una vez a donde estás y enderezan un mapa girado. El terreno 3D inclina el mapa que estás mirando.

## Tocar el mapa

- Un grupo hace zoom hasta lo que contiene.
- Los puntos que están en el mismo sitio se abren en abanico.
- Una actividad, una sección o una ruta abre una ventana. Cuando hay varias secciones bajo el toque, te pregunta cuál.

## Qué pasa bajo un punto

Con el mapa de calor activado, toca el mapa vacío cuando el zoom sea suficiente para dibujar recorridos, y Veloq lista lo que ha pasado por ahí. La hoja lleva el encabezado **{{label mapScreen.underPoint}}** y agrupa las actividades por ruta, por sección y "sin ruta". Con dos tipos de grupo, un filtro elige uno. Elige un grupo y se dibujan sus recorridos, y una flecha abre la ruta o la sección.

La hoja lista como máximo 500 actividades y dibuja como máximo 100 recorridos, y dice "de" cuando dibujó menos de los que encontró. El lugar donde tocas cuenta con un poco de margen alrededor, así que un toque junto a la carretera sigue encontrando la carretera. <!-- figure: the limits in persistence/under_point.rs -->

## El mapa de calor

Actívalo desde las capas, o desactívalo y borra sus teselas en Ajustes, Mapas. Se dibuja en tu teléfono a partir de tus propios recorridos. Cómo, y qué significan los colores, está en [el mapa de calor](../../maps-and-charts/advanced/the-heatmap/). Los estilos de mapa, el satélite y el 3D están en [estilos de mapa y cobertura de satélite](../../maps-and-charts/advanced/map-styles-and-satellite/) y [terreno en 3D](../../maps-and-charts/advanced/terrain-3d/). Los mapas que has visto se quedan para usarlos sin conexión: [mapas sin conexión](../../maps-and-charts/advanced/offline-maps/).
