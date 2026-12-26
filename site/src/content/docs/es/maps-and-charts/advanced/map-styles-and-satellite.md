---
title: Estilos de mapa y cobertura satelital
description: Qué dibuja cada uno de Claro, Oscuro, Satélite e Inteligente, y por qué las imágenes son nítidas en unos países y en otros no.
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

En {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** elige lo que dibuja un mapa: el mapa claro, el mapa oscuro, imágenes de satélite, o **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** deja que un tipo de actividad use un estilo distinto, o un ajuste de 3D distinto, del resto.

{{walk settings-maps}}

## Qué dibuja cada estilo

Claro y Oscuro son el mapa vectorial: carreteras, agua y rótulos dibujados en el teléfono a partir de teselas. {{label settings.satellite}} es fotografía aérea. **{{label settings.smartSatellite}}** es las dos cosas: imágenes donde son nítidas, el mapa vectorial donde no.

## Por qué las imágenes son nítidas en algunos sitios

Ningún proveedor tiene fotografía nítida de todo el mundo. Veloq le pregunta a varios.

- **Los proveedores regionales** son levantamientos aéreos nacionales o estatales, como swisstopo para Suiza, IGN para Francia, NAIP para Estados Unidos, y los de varios estados alemanes y otros países. Cada uno responde solo por el terreno dentro de sus propios recuadros y niveles de zoom, y la app los lista en un orden que dice cuál se dibuja encima donde dos se solapan.
- **La capa global** son las imágenes sin nubes de Sentinel-2. Responde en todas partes, y pierde detalle pasado el zoom de tesela 14, así que de cerca es un borrón.

Una tesela se le pide al proveedor regional que tenga ese terreno. El área de un proveedor es un rectángulo sobre un país que no es un rectángulo, así que cerca de una frontera puede responder con una imagen que guarda para "aquí no hay imágenes". Veloq conoce esas imágenes, trata una como ausencia de tesela y le pregunta al siguiente proveedor.

## Qué hace Inteligente

{{diagram map-picks-satellite}}

Inteligente es "imágenes solo cuando son nítidas". Se dibujan imágenes cuando el teléfono tiene conexión y un proveedor regional cubre el terreno que muestra el mapa. En otros sitios se dibuja el mapa alternativo, y el ajuste **{{label settings.smartFallback}}** dice cuál: **{{label settings.smartFallbackTheme}}** sigue el tema claro u oscuro de la app, o puedes fijarlo en {{label settings.light}} o {{label settings.dark}}. Ese ajuste solo aparece mientras alguna elección sea Inteligente.

La nitidez se pregunta por el terreno que muestra el mapa. El mapa de una actividad pregunta por su ruta. El mapa de todo pregunta una vez, por el terreno en el que se abre primero, y conserva su respuesta, para que el estilo no cambie bajo tus dedos mientras te desplazas.

## Satélite sin conexión

Las imágenes nunca se guardan en el teléfono. Sin conexión no hay nada que dibujar, así que un mapa en Satélite dibuja en su lugar el mapa vectorial del tema. Tu elección no se toca, y las imágenes vuelven cuando vuelve la conexión. El mapa vectorial sí se guarda, y por eso es el que suple. Mira [Mapas sin conexión](../offline-maps/).

## Créditos

Cada fuente pide que se la acredite. El mapa muestra un crédito corto de la fuente que está dibujando, y la pantalla de licencias tiene cada crédito y licencia completos.
