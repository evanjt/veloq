---
title: Rutas y secciones en cinco minutos
description: Qué son las rutas y las secciones, dónde viven en la app y las dos cosas que conviene hacer primero.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Abre **{{label settings.routesAndSections}}** en Ajustes para ver lo que Veloq ha encontrado. Todo lo que aparece en esta página sale de actividades que ya has sincronizado.

{{walk settings-routes-and-sections}}

## Rutas

Una ruta es un grupo de actividades que siguieron el mismo camino. Dos actividades entran en la misma ruta cuando se solapan al menos un {{fact matching.minMatchPercent}} por ciento, sus longitudes difieren menos de un {{fact matching.lengthDifferencePercent}} por ciento y cada una mide al menos {{fact matching.minRouteMetres}} metros. El sentido no importa. El circuito del domingo hecho en el sentido de las agujas del reloj y luego al revés es una sola ruta.

El botón **{{label narrow.climb}}** filtra la lista por desnivel, una medida cada vez. **{{label narrow.climbTotal}}** conserva las rutas cuya actividad representativa subió dentro del rango, en metros, o en pies con unidades imperiales. **{{label narrow.climbPerKm}}** conserva las rutas cuyo desnivel dividido por la longitud de esa actividad cae dentro del rango, en metros por kilómetro, o en pies por milla con unidades imperiales. Una actividad de menos de un kilómetro no tiene cifra por kilómetro, así que su ruta queda fuera mientras ese rango esté activo. Una ruta sin desnivel queda fuera siempre que haya un rango de desnivel activo. Al elegir la otra medida se borra el rango que tenías.

Toca **{{label routes.filters}}** para abrir el panel de filtros. Los botones **Within**, de cinco a cincuenta kilómetros, conservan las rutas que están a la distancia que elijas desde donde estás. Necesitan tu ubicación, y hasta que la permitas el panel te la pide. **{{label narrow.usualTime}}** conserva las rutas que sueles hacer dentro de un rango de tiempo. **{{label narrow.months}}** conserva las rutas que haces en los meses que elijas, en cualquier combinación de los doce. **{{label narrow.length}}** conserva las rutas dentro de un rango de longitud. Desnivel, longitud, tiempo habitual y meses se abren de uno en uno.

Con el panel cerrado, cada filtro activo aparece como un chip sobre la lista. Toca la cruz de un chip para quitar solo ese filtro. **{{label narrow.clearAll}}** los quita todos cuando hay dos o más activos.

{{walk insights-routes}}

## Secciones

Una sección es un tramo de camino que comparten varias de tus actividades. Veloq necesita varios pasos por un tramo antes de llamarlo sección. Cuanto más corto es el tramo, más pasos necesita, de {{fact sections.visitTiers.visits4}} para uno largo a {{fact sections.visitTiers.visits1}} para uno corto, y una biblioteca de más de {{fact sections.visitTiers.libraryOver}} actividades necesita {{fact sections.visitTiers.libraryExtra}} más. La tabla está en [cómo se encuentran las secciones](../advanced/how-sections-are-found/).

Cada sección guarda un solo trazado real: la línea que siguió una de tus propias actividades. Nunca es un promedio de varias actividades.

El botón **{{label narrow.climb}}** filtra la lista por desnivel, una medida cada vez. **{{label narrow.climbTotal}}** usa la cifra que muestra cada fila: el desnivel positivo de una sección que sube, el negativo de una que baja, y el mayor de los dos en una que no hace ni lo uno ni lo otro. Va en metros, o en pies con unidades imperiales. **{{label narrow.climbGrade}}** usa la pendiente media de la sección en porcentaje, con signo, así que una bajada tiene pendiente negativa. Una sección sin cifra para la medida elegida queda fuera mientras haya un rango de esa medida activo, y al elegir la otra medida se borra el rango que tenías. Las unidades métricas o imperiales siguen el ajuste de [pantalla, unidades e idioma](../../activities-and-the-map/display-units-and-language/).

Toca **{{label routes.filters}}** para abrir el mismo panel de filtros que usa la lista de rutas. Los botones **Within**, de cinco a cincuenta kilómetros, conservan las secciones que están a la distancia que elijas desde donde estás, y necesitan tu ubicación. **{{label narrow.faster}}** y **{{label narrow.slower}}** conservan las secciones cuyos últimos 3 pasos fueron en esa dirección por encima de la dispersión propia de la sección, cuando tiene seis pasos. Solo se puede activar uno de los dos. La nota de debajo dice: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** y **{{label narrow.kindDescents}}** conservan todas las secciones, solo las que suben o solo las que bajan. **{{label narrow.lastDone}}** conserva las secciones que has hecho en los últimos 7, 30, 90 o 365 días. Desnivel, longitud y última vez se abren de uno en uno.

Con el panel cerrado, cada filtro activo aparece como un chip sobre la lista. Toca la cruz de un chip para quitar solo ese filtro. **{{label narrow.clearAll}}** los quita todos cuando hay dos o más activos.

{{walk insights-sections}}

## Dos cosas que conviene hacer primero

1. Abre una sección que haces a menudo y mira sus mejores esfuerzos. Es la forma más rápida de ver para qué sirve la página.
2. Ponle un nombre que reconozcas. Para renombrarla, ve a la página de la sección.

## Cuando algo se ve mal

Una sección demasiado larga, demasiado corta o que se tragó un aparcamiento se puede arreglar a mano. Mira [arreglar una sección](../fixing-a-section/). Si todo el mapa se ve raro, empieza por los ajustes, y [ajuste fino](../advanced/tuning/) explica qué hace cada uno.

Si desactivas la coincidencia de rutas en Ajustes, Veloq deja de agrupar actividades. Lo que ya encontró se queda donde está.
