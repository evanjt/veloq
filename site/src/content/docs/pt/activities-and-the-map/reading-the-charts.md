---
title: Ler os gráficos
description: Uma faixa por fluxo, o marcador que acompanha o seu dedo, a tabela de intervalos e as zonas.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

Os gráficos são a primeira aba de uma atividade. Cada fluxo que a atividade tem ganha uma faixa, e as faixas se empilham em um eixo compartilhado para você descer o olho pela página: a subida na faixa de altitude, a frequência cardíaca subindo logo abaixo.

## Faixas

Os chips ligam e desligam as faixas:

| Chip | Mostra |
|---|---|
| Power | watts |
| HR | frequência cardíaca |
| Cad | cadência, em passos por minuto a pé |
| Speed | para todo esporte que não é lido como ritmo |
| Pace | para corridas e caminhadas, e para natação por 100 m ou 100 jd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | ritmo ajustado pela inclinação, vindo do intervals.icu |
| Elev | altitude |
| Grade | inclinação suavizada |
| W'bal | balanço de W', vindo do intervals.icu |
| Temp | a temperatura do aparelho |
| {{label chartTypes.airTemp}} | temperatura do ar |
| {{label chartTypes.feels}} | sensação térmica |
| {{label chartTypes.wind}} | velocidade do vento, com o ponto cardeal do vento no ponto até onde você arrasta |
| {{label chartTypes.gust}} | velocidade das rajadas de vento |

As quatro faixas de clima são o clima que o intervals.icu guarda para a atividade, então uma atividade sem clima não tem essa ficha. O Veloq não consulta nenhum serviço de clima. O título de cada faixa termina com a sua fonte, para que a temperatura do aparelho e a do clima não se confundam.

Um chip só existe quando a atividade tem o fluxo, então uma natação não tem o chip Power, e você nunca vê velocidade e ritmo juntos. O ritmo ajustado pela inclinação e o balanço de W' vêm do intervals.icu, então uma atividade de um arquivo, de uma gravação ou de um app de saúde não tem nenhum dos dois.

Na primeira vez, você vê potência para um esporte que a mede, ritmo para natação e frequência cardíaca para o resto. Pelo menos uma faixa fica sempre ligada, e o que você escolhe vale para todas as atividades. A altura de cada faixa diminui conforme entram mais faixas, para todas caberem.

Cada faixa desenha a própria linha de média. Velocidade e ritmo fazem a média da distância sobre o tempo em movimento, e um trecho mais lento que a velocidade de pausa automática do esporte conta como parado: fica fora da linha de ritmo e da média.

O eixo horizontal pode ser distância ou tempo.

## Seguir um ponto

Ponha o dedo em um gráfico e arraste para o lado. Um marcador acompanha no mapa. Você não precisa segurar antes. Arrastar para cima ou para baixo continua rolando a página. Um toque fixa um ponto.

Quando uma atividade longa tem mais amostras do que o gráfico tem pixels, cada pixel guarda a primeira, a menor, a maior e a última, para o pico de um tiro de velocidade não ser suavizado.

O gráfico pode ir para tela cheia, o que vira o celular para a horizontal. **Mostrar dados** apresenta o mesmo gráfico como tabela, que também é o que um leitor de tela lê.

{{walk activity-charts}}

## Intervalos e voltas

Sob as faixas há uma tabela, com o título Intervalos ou Voltas conforme o que são os itens, com distância, tempo, velocidade ou ritmo, frequência cardíaca e potência de cada um. Chips acima dela dão a contagem e o tempo total por zona. Toque em uma linha e o trecho dela é marcado no mapa. Toque de novo para limpar. A tabela fica aberta, não recolhida.

## Zonas

Uma linha mostra uma prévia do tempo que você passou em cada zona. Toque nela para abrir a página completa.

{{walk activity-zones}} De onde vêm os limites, e por que uma frequência cardíaca no limite conta onde conta, está em [tempo nas zonas](../../maps-and-charts/advanced/time-in-zones/).
