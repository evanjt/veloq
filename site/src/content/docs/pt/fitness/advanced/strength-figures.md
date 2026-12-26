---
title: Números de força
description: Como séries ponderadas, o mapa do corpo, equilíbrio, progressão e repetição máxima estimada são calculados.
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

A aba de Força em Insights conta séries. Esta página diz quanto vale uma série e como cada número da aba é montado a partir delas.

Força é uma aba em Insights, **{{label insights.strength}}**. Ela aparece quando a sua biblioteca tem séries de força, ou sabe de atividades de força cujos arquivos ainda vão chegar.

{{walk insights-strength}}

## De onde vêm as séries

O arquivo de uma atividade de força lista as suas séries. Uma sessão que você gravou no Veloq também as lista. Só contam as séries de trabalho: descansos, aquecimentos e desaquecimentos não.

## Séries ponderadas

Uma série é creditada a todo músculo que o exercício trabalha. Um músculo que o exercício trabalha primeiro conta um, e um que ele trabalha em segundo conta meio. Essa soma são as **séries ponderadas** do músculo, e é a unidade em que a maior parte da aba fala.

O **volume** de uma série é o peso vezes as repetições. Uma série sem repetições, como uma isometria ou uma caminhada com carga, não tem volume.

## O mapa do corpo

O mapa sombreia {{fact strength.diagramShades}} níveis sobre os 15 grupos musculares, de frente e de costas. O topo de cada tom é um número redondo (1, 2, 2,5 ou 5 vezes uma potência de dez), escolhido para que o músculo mais exigido caia no tom mais alto. Toque num músculo, ou segure e arraste pelo mapa, para lê-lo.

Quais músculos um exercício trabalha vem de uma tabela própria do Veloq, por categoria de exercício, com uma entrada para cada exercício nomeado que difere da sua categoria.

## Equilíbrio

**{{label insights.strengthBalance.volumeSplit}}** compara as séries ponderadas em três pares de músculos opostos: quadríceps e posteriores de coxa, peitoral e parte superior das costas, bíceps e tríceps. Para cada par, o lado maior é dividido pelo menor:

| Razão                                                                | Lê-se como                                  |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Abaixo de {{fact strength.watchRatio}}                               | Equilibrado                                 |
| {{fact strength.watchRatio}} até {{fact strength.imbalancedRatio}}   | Vale acompanhar                             |
| {{fact strength.imbalancedRatio}} ou mais                            | Desequilibrado                              |
| Um lado não tem nenhuma                                              | {{label insights.strengthBalance.oneSided}} |

Um par com menos de {{fact strength.minBalanceSets}} séries ponderadas nos dois lados juntos fica de fora, seja qual for a razão: duas séries contra uma é a mesma razão que vinte contra dez, e diz muito menos. Nenhum lado é chamado de o melhor.

## Progressão

A progressão compara a média de séries ponderadas das duas últimas semanas com a das duas primeiras semanas do período que ela olha. Uma mudança de {{fact insights.volumeChangePercent}} por cento ou mais é chamada de alta ou baixa, e qualquer coisa menor, de estável. Um músculo sem nada nas duas primeiras semanas e com algo depois aparece como alta.

## Repetição máxima estimada

Para uma série de uma a dez repetições, a estimativa é peso × (1 + repetições ÷ 30). Uma série fora dessa faixa não dá nenhuma. Toque num exercício para ver a sua melhor série, o seu melhor volume, a sua repetição máxima estimada ao longo do tempo e cada sessão.

## Corrigindo um exercício

Um relógio pode nomear uma série errado. Nos exercícios de uma atividade você pode selecionar séries, escolher qual exercício elas eram, e **{{label strength.revertCorrection}}** as devolve. A aba então conta as séries corrigidas.
