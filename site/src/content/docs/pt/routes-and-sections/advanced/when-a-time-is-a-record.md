---
title: Quando um tempo é um recorde
description: Por que uma atividade bateu ou não um recorde pessoal numa rota ou seção.
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Você fez uma rota ou uma seção mais rápido que antes e não ganhou um recorde, ou uma atividade que você esperava mais lenta ganhou. Esta página diz quais tempos contam e por quê.

{{diagram effort-counts-for-record}}

Um recorde é o seu esforço contado mais rápido num sentido, para um esporte. Uma atividade no sentido contrário, ou em outro esporte, é classificada por conta própria.

Uma passada fora da faixa de distância não é classificada. A tabela de voltas a marca com "Outside the distance band", e ela continua na lista.

Uma passada cujo tempo foi projetado sobre um chão que a gravação não cobriu é desenhada, mas só é classificada quando nenhuma passada no seu sentido foi cronometrada no chão. Caso contrário ela fica fora da ordem, e nunca toma um lugar acima da passada que tem o recorde.

{{walk section-laps-outside-band}}

## Numa seção

Toda passada cronometrada conta. Uma passada é cronometrada quando você chega ao portão de cada ponta da seção, um na linha de largada e outro na de chegada. Uma passada que nunca alcança os dois portões não tem tempo, então é desenhada mas não classificada. [Lendo uma seção](../../reading-a-section/) mostra como uma passada que para antes do fim é tratada.

Uma seção não tem limite de distância, porque os dois portões fixam o chão que é cronometrado.

## Numa rota

Uma rota é cronometrada numa atividade inteira, então uma atividade que cortou caminho bateria o recorde percorrendo menos chão. Para impedir isso, uma tentativa só conta para o recorde de uma rota quando a distância dela fica perto da distância usual da rota.

A distância usual é a mediana das distâncias das tentativas da rota naquele esporte e sentido. A faixa em torno dela é de {{fact routes.recordBandPercent}}% para ciclismo e corrida, e de {{fact routes.recordBandOtherPercent}}% para qualquer outro esporte. A borda está dentro.

Por exemplo, um circuito cujas tentativas têm mediana de 40 km, feito de bicicleta, tem uma faixa de 38 a 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Tentativa | Distância | Conta |
|---|---|---|
| Encurtada | 38,5 km | Não, fora da faixa, então é desenhada mas nunca fica com o recorde <!-- figure: an attempt in the worked example --> |
| Feita como de costume | 40,2 km | Sim <!-- figure: an attempt in the worked example --> |
| Com um pequeno desvio | 41 km | Sim <!-- figure: an attempt in the worked example --> |
| Volta longa | 43 km | Não <!-- figure: an attempt in the worked example --> |

Uma tentativa fora da faixa continua na sua lista, com o tempo dela. Ela não pode ser o seu recorde.

Uma rota também precisa de pelo menos três saídas contadas naquele esporte e sentido antes de qualquer uma delas ser um recorde. A mais rápida de duas ainda não é. Cópias da mesma saída contam uma vez. A página da rota, o feed, a notificação e os Insights usam essa regra. Uma seção não tem esse mínimo.

## Empates e duas voltas

Dois esforços com o mesmo tempo classificam o mais antigo primeiro, já que ele marcou primeiro. Duas voltas de uma mesma saída são classificadas na ordem em que foram feitas.

## Quando a regra muda

Quando uma versão muda o que conta como passada, o app recontabiliza todas as seções na próxima abertura e mostra as contagens antigas até as novas ficarem prontas.
