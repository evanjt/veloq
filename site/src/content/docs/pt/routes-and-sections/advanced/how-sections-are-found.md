---
title: Como as seções são encontradas
description: A regra do detector para o que é uma seção, passo a passo.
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

Uma regra define uma seção: **um trecho contínuo de corredor com composição de tráfego quase constante.** O resto desta página é essa frase desmontada.

{{diagram stretch-becomes-section}}

## 1. Evidência

Cada trajeto é posto sobre uma grade de células com cerca de {{fact sections.cellMetres}} metros de lado. Para cada célula, o detector registra quais trajetos passam por ela e se cada um passa uma, duas ou três ou mais vezes. A contagem leva a altitude em conta, então os lances de uma serpentina não a inflam.

## 2. Partição do tráfego

Células vizinhas são unidas quando os mesmos trajetos passam por elas, com folga de um trajeto para a oscilação do GPS, e esses trajetos passam o mesmo número de vezes. Duas células lado a lado numa estrada larga se unem. Uma bifurcação divide o trecho. Uma mudança em quanto a estrada é usada também: a haste de um pirulito é percorrida duas vezes e o laço uma, e a haste e o laço são trechos diferentes.

A sensibilidade de divisão é a parcela do tráfego que um ramo precisa levar para valer como bifurcação. O padrão é {{fact sections.divergencePercent}} por cento.

## 3. Só fronteiras visíveis sobrevivem

Um corte entre dois trechos só permanece onde o ramo é, ele mesmo, uma seção. Um corte que ninguém conseguiria ver no mapa encerraria uma seção sem um motivo que você pudesse apontar. Retornos, bocas de laço e lugares onde muitas atividades começam ou terminam são as exceções, já que cada um é um motivo visível para acabar. A página da seção nomeia o motivo que ela manteve para cada ponta, como [Lendo uma seção](../../reading-a-section/) descreve.

As seções são disjuntas por construção. Nenhuma sobreposição é removida depois.

## 4. Apoio

Um trecho vira uma seção quando atividades suficientes o cobrem, e o número depende do comprimento dele:

| Comprimento | Visitas necessárias |
|---|---|
| abaixo de {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} a {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} a {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m ou mais | {{fact sections.visitTiers.visits4}} |

Uma biblioteca com mais de {{fact sections.visitTiers.libraryOver}} atividades precisa de {{fact sections.visitTiers.libraryExtra}} visita a mais em cada linha. Há também um comprimento mínimo, {{fact sections.minLengthMetres}} metros por padrão.

## 5. Geometria

A parte de cada atividade no trecho é reduzida a uma só passada. O detector escolhe a medoide, a atividade mais próxima de todas as outras, e desenha a seção sobre os pontos dessa própria atividade. As outras passadas são medidas contra essa linha para a confiança e a dispersão da seção. Uma seção é sempre chão que alguém percorreu. Nunca é uma média, e nunca é costurada a partir de várias atividades.

## 6. Quando uma linha se move

Uma atividade nova pode fazer o detector preferir uma linha um pouco diferente para uma seção. Uma linha que se desloca até {{fact sections.sidewaysWaitMetres}} metros para o lado, e cujas pontas se movem menos de {{fact sections.endWaitMetres}} metros, é redesenhada na hora. Uma linha que se move mais para o lado, ou cuja ponta se move mais, espera até {{fact sections.changeConfirmations}} atividades seguidas a desenharem ali. Uma seção cujo uso passa para um caminho ao lado do antigo o acompanha, mas dois caminhos a poucos metros um do outro não podem se revezar no desenho. Atividades sincronizadas juntas contam uma a uma, então uma biblioteca sincronizada de uma vez termina na mesma linha que uma sincronizada atividade por atividade.

## Um só conjunto

Por padrão todos os esportes são detectados juntos, então uma estrada que um corredor e um ciclista dividem leva as passadas dos dois. O esporte da seção é definido a partir das passadas depois do corte.
