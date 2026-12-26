---
title: Curvas de potência e de ritmo
description: Como a curva de potência e as curvas de ritmo são calculadas no celular, e o que só o intervals.icu fornece.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Uma curva de potência responde a uma pergunta: qual é a maior potência que você sustentou para cada duração? Uma curva de ritmo responde o mesmo para corrida e natação: qual é o mais rápido que você cobriu cada distância?

Onde o intervals.icu fornece as curvas, o Veloq desenha as dele, com os modelos de potência dele. Para as atividades que ele não fornece, o Veloq calcula as curvas no celular, e avisa isso no gráfico.

## As curvas

Para cada atividade, o Veloq guarda o melhor resultado em {{fact curves.durations.length}} durações, da explosão mais curta até duas horas, e em {{fact curves.distances.length}} distâncias. Uma curva da biblioteca pega o melhor de todas as atividades da janela. As janelas são os últimos 7, 30, 42, 90, 180 e 365 dias, e todo o histórico.

O Veloq lê no máximo {{fact curves.maxRideHours}} horas de uma atividade, já que mais que isso é uma gravação esquecida ligada. Uma leitura de potência ausente conta como zero watt. Uma leitura vale pelos segundos até a seguinte, através da lacuna que o relógio da atividade costuma deixar: o passo do meio, ou o passo mais longo de até dez segundos que continua se repetindo, então um relógio que só grava numa mudança, com um a oito segundos de intervalo, é lido como contínuo. Uma lacuna maior, ou uma única parada do gravador, é uma falha: conta como zero watt na potência e encerra a sequência na frequência cardíaca. No ritmo, um passo mais rápido do que uma pessoa consegue se mover (12,5 m/s correndo, 8 m/s caminhando, 4 m/s nadando) é um ponto de GPS ruim, e o esforço é interrompido ali em vez de ganhar crédito pelo salto. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modelos

O Veloq não ajusta nenhum modelo próprio. Onde o intervals.icu fornece uma curva, os modelos dele (potência crítica, W′ e o resto, e velocidade crítica e D′ na corrida) são mostrados como ele os enviou. Uma curva calculada no celular mostra os seus melhores resultados e nenhum modelo, e o mesmo vale para uma curva fornecida cujos melhores resultados mudaram depois que o intervals.icu foi removido, já que o modelo não os descreve mais.

## FTP estimado

Nenhum FTP estimado é calculado no celular. Um dia mostra o valor que o intervals.icu forneceu, ou nenhum, e uma estimativa nunca é tomada como o seu FTP. O mesmo vale para o ritmo limiar: uma leitura é uma que o intervals.icu forneceu.

Uma versão que ajustava esses números por conta própria deixou alguns numa biblioteca. Na próxima vez que os números da biblioteca forem atualizados, o Veloq apaga as velocidades críticas que ele ajustou, levando as leituras de ritmo limiar em dias com uma corrida ou natação que o intervals.icu não fornece, e deixa todas as outras leituras.

## A linha de FTP

A linha tracejada de FTP na curva de potência tem o rótulo "FTP setting". Ela lê o FTP de ciclismo que {{label thresholds.title}} mostra, das suas configurações de esporte no intervals.icu ou de um arquivo de atividade, e nunca uma estimativa. Um valor que você digita em {{label thresholds.title}} só move a linha onde o Veloq calculou aquela atividade. Onde o intervals.icu fornece o FTP, não move.

## O que fica com o intervals.icu

Algumas curvas e números são sempre só do intervals.icu: a curva de ritmo ajustado pela inclinação, o balanço de W′, TRIMP e esforço, a recuperação da frequência cardíaca e os modelos de potência extras. Uma biblioteca sem intervals.icu não os mostra.
