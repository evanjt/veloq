---
title: Cifras de fuerza
description: Cómo se calculan las series con peso, el diagrama del cuerpo, el equilibrio, la progresión y la repetición máxima estimada.
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

La pestaña Fuerza de Insights cuenta series. Esta página dice cuánto vale una serie y cómo se construye con ellas cada cifra de la pestaña.

Fuerza es una pestaña de Insights, **{{label insights.strength}}**. Aparece cuando tu biblioteca tiene series de fuerza, o sabe de actividades de fuerza cuyos archivos todavía están por llegar.

{{walk insights-strength}}

## De dónde salen las series

El archivo de una actividad de fuerza lista sus series. Una sesión que grabaste en Veloq también las lista. Solo cuentan las series activas: los descansos, los calentamientos y las vueltas a la calma no.

## Series con peso

Una serie se acredita a cada músculo que trabaja su ejercicio. Un músculo que el ejercicio trabaja en primer lugar cuenta uno, y uno que trabaja en segundo lugar cuenta la mitad. Esa suma son las **series con peso** del músculo, y es la unidad en que habla casi toda la pestaña.

El **volumen** de una serie es su peso por sus repeticiones. Una serie sin repeticiones, como una sujeción o un transporte, no tiene volumen.

## El diagrama del cuerpo

El diagrama sombrea {{fact strength.diagramShades}} niveles sobre los 15 grupos musculares, por delante y por detrás. El tope de cada sombra es una cifra redonda (1, 2, 2,5 o 5 veces una potencia de diez), elegida para que el músculo más trabajado caiga en la sombra más alta. Toca un músculo, o mantén y arrastra por el diagrama, para leerlo.

Qué músculos trabaja un ejercicio es una tabla propia de Veloq, por categoría de ejercicio, con una entrada para cada ejercicio con nombre que difiere de su categoría.

## Equilibrio

**{{label insights.strengthBalance.volumeSplit}}** compara las series con peso de tres pares de músculos opuestos: cuádriceps e isquiotibiales, pecho y parte alta de la espalda, bíceps y tríceps. En cada par se divide el lado mayor entre el menor:

| Razón                                                                | Se lee como                                 |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Por debajo de {{fact strength.watchRatio}}                           | Equilibrado                                 |
| De {{fact strength.watchRatio}} hasta {{fact strength.imbalancedRatio}} | A vigilar                                |
| {{fact strength.imbalancedRatio}} o más                              | Desequilibrado                              |
| Un lado no tiene ninguna                                             | {{label insights.strengthBalance.oneSided}} |

Un par con menos de {{fact strength.minBalanceSets}} series con peso entre los dos lados juntos se deja fuera, sea cual sea su razón: dos series contra una es la misma razón que veinte contra diez, y dice mucho menos. Ningún lado se llama el mejor.

## Progresión

La progresión compara las series con peso medias de las dos últimas semanas con las de las dos primeras de las semanas que mira. Un cambio del {{fact insights.volumeChangePercent}} por ciento o más se llama subida o bajada, y cualquier cosa menor, estable. Un músculo sin nada en las dos primeras semanas y con algo desde entonces se lee como subida.

## Repetición máxima estimada

Para una serie de una a diez repeticiones, la estimación es peso × (1 + repeticiones ÷ 30). Una serie fuera de ese rango no da ninguna. Toca un ejercicio para ver su mejor serie, su mejor volumen, su repetición máxima estimada a lo largo del tiempo y cada sesión.

## Corregir un ejercicio

Un reloj puede nombrar mal una serie. En los ejercicios de una actividad puedes seleccionar series, elegir el ejercicio que eran, y **{{label strength.revertCorrection}}** las devuelve a como estaban. La pestaña cuenta entonces las series corregidas.
