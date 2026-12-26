---
title: Tempo em zonas
description: De onde vêm as zonas de frequência cardíaca e de potência de uma atividade e como o tempo em cada uma é contado.
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

A aba Gráficos de uma atividade tem **{{label activity.timeInHRZones}}** e **{{label activity.timeInPowerZones}}**: para cada zona, a faixa que ela cobre e o tempo e a parte passados nela. Esta página diz de onde vêm essas faixas e esses tempos.

{{walk activity-zones}}

## Zonas de frequência cardíaca

Cada zona é uma faixa de batimentos por minuto, escrita pelo seu limite superior. Os limites vêm do primeiro destes que tiver algum:

1. as zonas da própria atividade, como a atividade foi guardada;
2. as zonas do esporte nas suas configurações de esporte;
3. um padrão: as zonas terminam em 0,6, 0,7, 0,8, 0,9 e 1,0 da FC máxima.

Um limite pertence à zona que ele fecha, então uma leitura exatamente sobre um limite está na zona de baixo. Uma leitura acima do limite mais alto está na zona mais alta. Uma leitura que não seja um número positivo não está em nenhuma.

### Qual FC máxima

As zonas padrão precisam de uma FC máxima, e o cartão diz qual foi usada. O Veloq pega a primeira que tiver, nesta ordem:

1. o limite mais alto das zonas da própria atividade;
2. um valor de um arquivo ou de um conector;
3. a FC máxima nas suas configurações de esporte para aquele esporte;
4. um valor reserva de {{fact zones.defaultMaxHr}} bpm.

O cabeçalho diz **{{label activity.zoneMaxFromActivity}}** ou **{{label activity.zoneMaxFromSettings}}** para a primeira e a terceira. Quando o valor reserva foi usado, o cartão diz isso, "{{label activity.zoneMaxDefault}}", e leva às configurações de limiar, já que {{label activity.zoneMaxDefaultHint}}.

### O tempo em cada zona

Se a atividade traz o próprio tempo em cada zona, e esses tempos somam alguma coisa, são eles que o cartão mostra. Se não, o Veloq classifica o fluxo de frequência cardíaca nas faixas, e cada leitura conta pelo tempo em que foi mantida. As partes são números inteiros que somam o total.

## Zonas de potência

As zonas de potência são porcentagens do FTP da atividade. Os limites superiores das zonas são guardados como porcentagens dele, e a zona depois do último limite não tem teto. Os tempos são os da própria atividade, um por zona. Uma atividade sem FTP não tem faixas de potência, já que não há nada de onde tirar as porcentagens.
