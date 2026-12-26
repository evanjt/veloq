---
title: Sono e bem-estar
description: De onde vêm a sua VFC, frequência cardíaca de repouso, sono, peso, passos e os valores do Garmin, como as linhas de tendência são suavizadas e como escolher uma fonte.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Embaixo do gráfico de condicionamento há um cartão sobre como o seu corpo está: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** e **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Se nada fornecer dados de bem-estar ao Veloq, o cartão nem aparece. Escolha um período e cada linha mostra o mínimo, o máximo e a média dele. Arraste para ler um dia.

## De onde vem cada valor

Quatro coisas podem fornecer bem-estar: o intervals.icu, uma conexão com o Garmin, o Health Connect no Android e o Apple Health no iPhone e no iPad. Para cada dia, o Veloq pega cada valor da **primeira fonte na sua ordem que tenha aquele valor**. A VFC pode vir do Garmin enquanto o peso vem do intervals.icu no mesmo dia. O peso também lê os arquivos de atividade que você importou, depois das quatro fontes.

Por padrão a ordem é intervals.icu, Garmin, Health Connect, Apple Health. Com dois ou mais conectores ativos, um controle **{{label sources.wellnessOrder.title}}** aparece na tela da Conta. Mova um conector para cima ou para baixo, ou defina **{{label sources.wellnessOrder.useFrom}}** para um único conector.

O que cada um pode fornecer:

- **Garmin** (precisa da sua chave do Garmin): frequência cardíaca de repouso, VFC como a média da noite passada, sono, pontuação de sono, peso, gordura corporal, VO2max e passos. Só o Garmin fornece também Body Battery, o estresse dele, respiração e oximetria.
- **Health Connect** (Android): frequência cardíaca de repouso, VFC, sono e peso.
- **Apple Health** (iPhone e iPad): frequência cardíaca de repouso, VFC, sono, peso e passos.
- **intervals.icu** é a única fonte de dor muscular, fadiga, estresse, humor e motivação.

## Passos e os valores do Garmin

Abaixo das cinco medidas o cartão acrescenta uma linha para cada um destes que os seus dias tiverem: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** e **{{label wellness.pulseOx}}**. Uma linha sem nenhum valor no período fica de fora. Arraste até um dia e o cartão diz de onde vieram os passos e o VO2max daquele dia, e quais valores são do Garmin.

**{{label wellness.garminStress}}** é o que o relógio mediu. Não é a pontuação de estresse que você registra por conta própria no intervals.icu, e as duas nunca dividem uma linha. Os mesmos valores aparecem quando você seleciona um dia no calendário de atividades.

## VFC não é um número só

Garmin, Apple Health e os outros medem a VFC de maneiras diferentes. O Veloq rotula cada uma ("HRV, overnight average", "HRV by SDNN"). Se as suas fontes mudarem de método no meio do caminho, todas as leituras continuam desenhadas, mas a linha se quebra onde o método muda, e a suavização nunca atravessa a quebra. O intervalo e a média ao lado da linha cobrem o método do dia exibido.

## Suavização

As leituras diárias são ruidosas. Toque no chip de suavização para escolher **{{label wellness.smoothingNone}}**, uma janela de 3 a 28 dias, ou **{{label wellness.smoothingAuto}}**. O Auto não usa suavização para uma semana e vai alargando conforme o período. A linha é suavizada, mas quando você arrasta até um dia a leitura é a do próprio dia.

## Setas no resumo

No cartão de resumo e no widget, uma seta compara hoje com a leitura mais próxima de um dia atrás (uma semana para o peso). Ela precisa de leituras anteriores para comparar e ignora mudanças pequenas demais para significar algo: 2 ms de VFC, 1 bpm de frequência cardíaca de repouso, 0,3 kg de peso. Peso, fadiga e forma nunca aparecem como melhores ou piores.
