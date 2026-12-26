---
title: Cuando cambia una sección o una ruta
description: Por qué una línea se mueve, se divide, se fusiona o se va, por qué puede tardar unas cuantas actividades y cómo leer lo que cambió.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Tus secciones no se dibujan una vez y ya. Cada actividad nueva es una prueba más, y de vez en cuando las pruebas dicen que una línea estaba un poco mal dibujada. Veloq la vuelve a dibujar y apunta por qué.

## Qué hace cambiar una sección

- **Una línea se mueve.** Las actividades nuevas pasan un poco al lado de la línea vieja, así que la línea se dibuja de nuevo sobre ellas. La sección es la misma sección sobre un terreno ligeramente distinto.
- **Una sección se divide.** Un corte más largo es un redibujo solo mientras conserva las actividades de la sección. Cuando dejaría fuera más del {{fact sections.splitShedPercent}} por ciento de ellas, es otro terreno y se separa como sección propia.
- **Dos secciones se fusionan.** Dos líneas resultan ser el mismo terreno. Una toma el relevo y la otra se retira dentro de ella. Una sección mucho más corta nunca se queda con el terreno de una mucho más larga.
- **Una sección se va.** El terreno deja de encontrarse, así que la sección se disuelve.

También puedes cambiar una sección tú, y eso también queda en su historial. [Arreglar una sección](../fixing-a-section/) lo cuenta.

## Por qué hacen falta varias actividades

Una actividad rara no debería redibujar tus secciones. Una línea que se desplaza hasta {{fact sections.sidewaysWaitMetres}} metros de lado, con sus extremos moviéndose menos de {{fact sections.endWaitMetres}} metros, se redibuja al momento. Cualquier cosa mayor espera a que {{fact sections.changeConfirmations}} actividades seguidas lo pidan. Una sección que deja de encontrarse se disuelve solo después de esa misma racha.

Así que un cambio aparece unas cuantas actividades después de la primera señal. Sincroniza una biblioteca de golpe y acaba con las mismas líneas que una sincronizada actividad a actividad.

## Dónde se ve un cambio

Abre una actividad y toca la pestaña **{{label activityDetail.tabs.sections}}**. Una sección cuya línea cambió alrededor de esa actividad lo dice en una línea bajo su fila. Una sección sin fila en la actividad lista su cambio en la tarjeta **{{label sectionHistory.changesTitle}}** debajo de la lista.

Toca un cambio para abrir el **{{label sectionHistory.title}}** de la sección. La entrada de la que vienes queda marcada, y la página se desplaza hasta ella. A la misma página se llega desde el menú de una sección.

{{walk activity-section-change}}

Una actividad estuvo cerca de un cambio. No lo causó, así que la línea dice qué le pasó a la sección y no quién lo hizo.

## Leer el antes y el después, y fijar una línea

Cada entrada dice qué cambió y, cuando puede, por qué: los extremos ahora están donde da la vuelta la mayoría de tus actividades, o se quitó un tramo porque pocas actividades lo cubren. Debajo se listan las actividades que llegaron después del cambio.

Una entrada de recorte tiene un botón **{{label sectionHistory.beforeAndAfter}}**. Dibuja la línea vieja y la nueva solas en el mapa, para que veas dónde se separan. Una entrada con una sola línea tiene **{{label sectionHistory.showOnMap}}** en su lugar.

Un recorte puede mover el récord. Cuando el mejor tiempo anterior se hizo sobre una extensión distinta, el récord se vuelve a calcular para el inicio y el final actuales de la sección, y la entrada lo dice. Las rachas de redibujos diminutos que no movieron nada se pliegan en una línea atenuada, como describe [Leer una sección](../reading-a-section/).

**Qué sujeta una fijación.** El historial guarda versiones de la línea. **{{label sectionHistory.revert}}** devuelve una y pregunta antes. La sección queda entonces fijada a esa línea, y la detección la deja ahí hasta que toques **{{label sectionHistory.unpin}}**. Soltarla también queda en el historial, y desde entonces la detección vuelve a dibujar la línea.

{{walk section-history}}

## Adónde van las secciones cuando se van

Una sección que se fusionó o se disolvió no se borra. Su página se abre en su historial, que dice qué fue de ella. Una sección fusionada apunta a la que la absorbió, y una sección con una línea guardada se puede restaurar. Cuando el terreno vuelve a formarse dentro de las {{fact sections.returnArrivals}} llegadas siguientes a la marcha de una sección, vuelve como esa misma sección, con su nombre y su historial.

Las secciones que sustituyó una actualización de la app también se guardan. Están listadas en **{{label sectionHistory.seeRetired}}**, en los ajustes de rutas y secciones, y restaurar una la devuelve tal como estaba.

{{walk settings-routes-and-sections}}

## Rutas

Una ruta es un grupo de actividades enteras, así que sus cambios van de quién está dentro. Su historial dice cuándo entró o salió una actividad, cuándo la ruta absorbió otra ruta o se fusionó con una, cuándo se separó una ruta de ella, cuándo se movió su actividad de referencia y cuándo se disolvió. Una actividad que entra muestra cuánto se parecía. [Cómo se emparejan las rutas](../advanced/how-routes-are-matched/) tiene la regla.

Una ruta que se fusionó con otra conserva su historial, y su página apunta a la ruta que la absorbió. Abre el historial de una ruta desde su página, igual que en una sección.
