---
title: Cómo se encuentran las secciones
description: La regla del detector para saber qué es una sección, paso a paso.
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Una sola regla define una sección: **un tramo máximo de corredor con una composición de tráfico casi constante.** El resto de esta página es esa frase, desmontada.

{{diagram stretch-becomes-section}}

## 1. Evidencia

Cada trazado se coloca sobre una cuadrícula de celdas de unos {{fact sections.cellMetres}} metros de ancho. Para cada celda el detector registra qué trazados pasan por ella, y si cada uno pasa una, dos o tres o más veces. El recuento tiene en cuenta la elevación, así que los tramos de una serie de curvas cerradas no lo inflan.

## 2. Partición por tráfico

Las celdas vecinas se unen cuando pasan por ellas los mismos trazados, con margen de uno por el temblor del GPS, y esos trazados pasan el mismo número de veces. Dos celdas una al lado de la otra en una carretera ancha se unen. Una bifurcación parte el tramo. También lo parte un cambio en la frecuencia de uso de la carretera: el tallo de una piruleta se recorre dos veces y su bucle una, y el tallo y el bucle son tramos distintos.

La sensibilidad de división es la parte del tráfico que debe llevar una rama para contar como bifurcación. El valor por defecto es el {{fact sections.divergencePercent}} por ciento.

## 3. Solo sobreviven los límites visibles

Un corte entre dos tramos se mantiene solo donde la rama es en sí misma una sección. Un corte que nadie podría ver en el mapa terminaría una sección sin una razón que señalar. Los cambios de sentido, las bocas de los circuitos y los lugares donde empiezan o terminan muchas actividades son las excepciones, porque cada uno es una razón visible para terminar. La página de la sección nombra la razón que conservó para cada extremo, como describe [Leer una sección](../../reading-a-section/).

Las secciones son disjuntas por construcción. Después no se quita ningún solapamiento.

## 4. Respaldo

Un tramo se convierte en sección cuando lo cubren suficientes actividades, y el número depende de su longitud:

| Longitud | Visitas necesarias |
|---|---|
| menos de {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| de {{fact sections.visitTiers.edge1}} a {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| de {{fact sections.visitTiers.edge2}} a {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m o más | {{fact sections.visitTiers.visits4}} |

Una biblioteca de más de {{fact sections.visitTiers.libraryOver}} actividades necesita {{fact sections.visitTiers.libraryExtra}} visita más en cada fila. También hay una longitud mínima, {{fact sections.minLengthMetres}} metros por defecto.

## 5. Geometría

El trozo de cada actividad en el tramo se reduce a una pasada. El detector elige el medoide, la actividad más cercana a todas las demás, y dibuja la sección sobre los propios puntos de esa actividad. Las otras pasadas se miden contra esa línea para la confianza y la dispersión de la sección. Una sección es siempre terreno que alguien recorrió. Nunca es un promedio, y nunca se cose a partir de varias actividades.

## 6. Cuando una línea se mueve

Una actividad nueva puede hacer que el detector prefiera una línea algo distinta para una sección. Una línea que se desplaza hasta {{fact sections.sidewaysWaitMetres}} metros hacia un lado, y cuyos extremos se mueven menos de {{fact sections.endWaitMetres}} metros, se redibuja al instante. Una línea que se mueve más hacia un lado, o cuyo extremo se mueve más, espera hasta que {{fact sections.changeConfirmations}} actividades seguidas la dibujan ahí. Una sección cuyo uso pasa a un camino junto al antiguo lo sigue, pero dos caminos separados unos pocos metros no pueden turnarse para ser dibujados. Las actividades sincronizadas juntas cuentan una cada una, así que una biblioteca sincronizada de una vez termina en la misma línea que una sincronizada salida a salida.

## Un solo conjunto

Por defecto todos los deportes se detectan juntos, así que una carretera que comparten una corredora y un ciclista lleva las pasadas de ambos. El deporte de la sección se calcula a partir de las pasadas después del corte.
