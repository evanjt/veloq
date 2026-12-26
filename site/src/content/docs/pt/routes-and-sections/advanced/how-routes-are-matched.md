---
title: Como as rotas são combinadas
description: Como um par de atividades é julgado como a mesma rota, com as distâncias e as porcentagens.
sidebar:
  order: 2
translatedFrom: e3cdf5c1323e4bfb9e164fc202282aca72cc59ba
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

Uma rota é um grupo de atividades inteiras. Um par de atividades entra num grupo quando passa em todos os testes abaixo.

{{diagram ride-becomes-route}}

## Os testes, em ordem

1. **Comprimento.** Cada atividade tem pelo menos {{fact matching.minRouteMetres}} metros.
2. **Comprimento parecido.** Os dois comprimentos diferem em no máximo {{fact matching.lengthDifferencePercent}} por cento do maior.
3. **Pontas.** O início e o fim de uma ficam a até {{fact matching.endpointMetres}} metros do início e do fim da outra, em qualquer ordem. Um circuito, cujo início e fim ficam a essa distância um do outro, pode começar em qualquer ponto dele, desde que cada início fique perto do trajeto da outra atividade.
4. **Forma.** As duas atividades são reamostradas e cada uma é medida contra a outra.

## A pontuação de forma

Para cada ponto de uma atividade, pega-se a distância até o ponto mais próximo da outra. A média dessas distâncias é a distância mínima média. Ela é tirada nos dois sentidos e os dois resultados são combinados numa média.

A pontuação é então uma reta entre duas distâncias:

| Distância média | Pontuação |
|---|---|
| {{fact matching.closeMetres}} m ou menos | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m ou mais | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| entre as duas | proporcional |

Atividades com {{fact matching.minMatchPercent}} por cento ou mais são candidatas ao mesmo grupo. Abaixo de {{fact matching.partialPercent}} por cento a correspondência é chamada de parcial e não tem sentido.

## Sentido

O sentido compara dois pareamentos de pontas: início com início e fim com fim, contra início com fim e fim com início. Ele chama um par de inverso só quando o segundo pareamento é mais próximo por pelo menos {{fact matching.reverseMarginMetres}} metros. Senão, diz igual. Dois circuitos são sempre iguais.

## Grupos

As atividades entram num grupo em cadeia: se A combina com B e B combina com C, as três são uma só rota, quer A combine com C por si só ou não. Um elo frouxo pode, portanto, juntar dois grupos.
