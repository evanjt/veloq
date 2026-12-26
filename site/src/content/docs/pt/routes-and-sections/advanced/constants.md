---
title: Constantes
description: Cada número por trás de rotas e seções, com o arquivo de onde ele é lido.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Cada número abaixo é lido do código quando este site é gerado, então não tem como destoar do app.

## Combinando rotas

| O quê | Valor |
|---|---|
| Distância média que dá 100% | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Distância média que dá 0% | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Menor pontuação que pode agrupar um par de atividades | {{fact matching.minMatchPercent}}% |
| Menor atividade que pode estar numa rota | {{fact matching.minRouteMetres}} m |
| Maior diferença de comprimento numa rota | {{fact matching.lengthDifferencePercent}}% |
| Distância entre pontas, e o tamanho de um circuito | {{fact matching.endpointMetres}} m |

## Detectando seções

| O quê | Valor |
|---|---|
| Proximidade | {{fact sections.proximityMetres}} m |
| Menor seção | {{fact sections.minLengthMetres}} m |
| Visitas para ser uma seção | {{fact sections.minVisits}} |

## Recordes de rota

| O quê | Valor |
|---|---|
| Faixa de distância em torno da mediana de uma rota, ciclismo e corrida | {{fact routes.recordBandPercent}}% |
| Faixa de distância, qualquer outro esporte | {{fact routes.recordBandOtherPercent}}% |

## Cronometrando uma seção

| O quê | Valor |
|---|---|
| Projeção que marca um tempo como estimativa | {{fact sections.estimatedFromMetres}} m |
| Melhores esforços listados por sentido | {{fact sections.bestEfforts}} |

## Seguindo uma rota

| O quê | Valor |
|---|---|
| Distância em que uma atividade entra | {{fact routes.joinMetres}} m |
| Distância em que uma atividade está fora da rota | {{fact routes.offRouteMetres}} m, por {{fact routes.offRouteFixes}} posições seguidas |
| Distância em que uma atividade voltou | {{fact routes.returnMetres}} m |
| Distância ao longo da rota que decide o sentido | {{fact routes.directionMetres}} m |
| Mudança de direção que forma uma curva | {{fact routes.turnDegrees}} graus |
| Distância sobre a qual uma curva é somada | {{fact routes.turnWindowMetres}} m |
