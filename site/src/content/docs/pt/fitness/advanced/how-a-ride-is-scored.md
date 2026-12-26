---
title: Como o tempo em zonas é contado
description: Como o Veloq conta o tempo em cada zona, no celular, para uma atividade que o intervals.icu não tem, e por que ele não calcula nenhuma carga.
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

Quando o intervals.icu tem uma atividade, a carga, a intensidade e os tempos por zona são dele, e o Veloq os mostra como estão. Para toda outra atividade (um arquivo importado, uma gravação do celular, uma atividade de uma chave da Garmin) o Veloq não calcula carga, intensidade, potência normalizada, eficiência nem desacoplamento, e não mostra número em vez de mostrar zero. Ele conta uma coisa por conta própria: o tempo passado em cada zona. Esta página traz a conta.

## Os segundos

Um gravador pode registrar uma leitura por segundo ou uma a cada poucos segundos. O Veloq espalha cada leitura pelos segundos até a seguinte, então um gravador que registra a cada poucos segundos ainda tem todos eles contados. Uma lacuna maior que {{fact rideScore.holdSeconds}} segundos é uma parada do gravador, e nada dela conta como movimento.

## Tempo em zonas

Cada segundo de potência vai para uma zona, até {{fact rideScore.zoneSlots}} delas, e cada segundo de frequência cardíaca vai para uma zona de frequência cardíaca. Os limites são os seus, onde você os definiu, e depois as configurações de esporte do intervals.icu. As zonas de potência são definidas a partir de um FTP, então uma atividade só conta zonas de potência quando há um FTP valendo no dia dela. Uma atividade sem zonas nem FTP de alguma fonte não tem tempos por zona: o Veloq não recorre a zonas próprias.

De onde vêm as zonas e os limiares está em [Limiares e zonas](../thresholds-and-zones/).

## Potência normalizada de um trecho

Quando você escolhe um trecho no gráfico de uma atividade, o Veloq dá a potência normalizada daquele trecho. Ele pega a média móvel da potência em {{fact rideScore.rollingSeconds}} segundos, eleva cada média à quarta potência, tira a média delas e depois a raiz quarta. Um trecho mais curto que a janela não tem valor. É um número do trecho que você escolheu, e não entra em nenhuma carga.

## Atualizando uma biblioteca grande

O Veloq conta as atividades mais antigas {{fact rideScore.pageSize}} por vez, das mais novas para as mais antigas, para o celular continuar respondendo enquanto uma biblioteca grande é atualizada.
