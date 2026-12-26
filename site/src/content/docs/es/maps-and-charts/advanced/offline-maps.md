---
title: Mapas sin conexión
description: Qué guarda el teléfono para que un mapa se dibuje sin conexión, cuánto puede guardar y qué hace cuando falta una tesela.
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq dibuja sus mapas con teselas. Una tesela es un cuadradito de mapa, descargado de un servidor de teselas. Esta página dice qué teselas guarda el teléfono y qué hace sin conexión.

## Qué se guarda

Todas las teselas de mapa pasan por un solo almacén en el teléfono, de dos tipos.

- **Teselas que has mirado.** Desplázate por un sitio y sus teselas se guardan para la próxima vez.
- **Una base alrededor de tus propias actividades.** Cuando una sincronización guarda un trazado, la app descarga los zooms bajos alrededor de por donde han pasado tus actividades, y los fija. Una tesela fijada es la última en irse. Así que un teléfono que sincroniza y luego pierde la conexión sigue teniendo un mapa del terreno que ha recorrido, y un desplazamiento perdido por otro sitio se descarta mucho antes.

La base tiene un tope de {{fact maps.groundSeedMb}} MB. Los dos zooms más bajos del mundo no están en el almacén: vienen dentro de la app, para que el mundo siga dibujando costas en su vista más amplia. No cuentan contra el límite y nunca se expulsan.

{{diagram map-tile-answered}}

## El límite

**{{label settings.tileCacheLimit}}** es lo máximo que puede contener el almacén. Las opciones son {{fact maps.tileBudgetChoicesMb}} MB, y el valor por defecto es {{fact maps.tileBudgetDefaultMb}} MB. Cuando el almacén se llena, se van primero las teselas leídas hace más tiempo y la base fijada se va la última. Un teléfono que lleve una cifra que la lista ya no ofrece pasa a la opción más grande igual o menor, y uno con una cifra que nunca fue un límite toma el valor por defecto. La fila muestra cuánto del límite se usa.

**{{label settings.tileCacheKeepAreas}}**, bajo el límite, decide si una sincronización descarga la base. Viene activada. Desactivarla detiene las nuevas descargas de teselas de terreno y de altura. Las teselas ya guardadas se quedan hasta que el límite las expulse. Las teselas de altura también esperan mientras el terreno 3D está desactivado para todos los tipos de actividad.

## Qué no se guarda

Las imágenes de satélite no se guardan, así que no están sin conexión, y ni las imágenes ni las teselas de altura del 3D tienen una caché propia. Sin conexión, un mapa en Satélite dibuja el mapa vectorial, que el almacén sí guarda. Mira [Estilos de mapa y cobertura satelital](../map-styles-and-satellite/). Las teselas de altura del 3D se descargan en segundo plano alrededor de tus propias carreteras al mismo almacén. Mira [Relieve 3D](../terrain-3d/).

El mapa de calor es aparte. Se dibuja en el teléfono a partir de tus trazados, no necesita conexión, y tiene su propio almacenamiento y su propio interruptor. Mira [El mapa de calor](../the-heatmap/).

## Cuando no se puede conseguir una tesela

Un servidor de teselas tiene imágenes de un país, y un país no es un rectángulo, así que un mapa cerca de una frontera puede pedir terreno del que el servidor no tiene nada. El servidor responde que no tiene esa tesela. Veloq recuerda esa respuesta para esa tesela y para todas las que están bajo ella, así que volver a desplazarse por el mismo terreno no vuelve a preguntar. Solo se recuerda esa respuesta: un tiempo de espera agotado o un error del servidor es un servidor con un mal rato, y la tesela se vuelve a pedir.
