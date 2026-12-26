---
title: Condicionamento em cinco minutos
description: A aba Condicionamento, suas quatro páginas e a ideia que explica de quem é o número que você está vendo.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

A aba **{{label navigation.fitness}}** é onde moram os números sobre *você*, em vez dos números de uma atividade. Quão em forma você está, quão cansado, como seus melhores esforços se comparam, quais são seus limiares.

{{walk tab-fitness}}

## Quatro páginas

Deslize para o lado ou toque no nome no topo.

- **{{label fitnessScreen.places.fitness}}** reúne o gráfico {{label fitnessScreen.fitnessAndFatigue}} e as suas tendências de bem-estar. [Condicionamento, fadiga e forma](../fitness-fatigue-and-form/) explica como ler.
- **{{label fitnessScreen.places.calendar}}** é o cartão da semana, um ano de dias coloridos pelo tempo que você se moveu, e este ano contra o anterior.
- **{{label fitnessScreen.places.performance}}** é a sua curva de potência ou ritmo. [Curvas e melhores esforços](../curves-and-best-efforts/) trata dela.
- **{{label fitnessScreen.places.trends}}** é zonas de treino, FTP estimado, limiar e desacoplamento aeróbico.

Um seletor de período (de uma semana a um ano) define o intervalo de Condicionamento, Desempenho e Tendências ao mesmo tempo. Na página Condicionamento o seletor fica sobre uma faixa com os dias do ano, um bloco para cada, sombreado pelo tempo que você se moveu, com o período escolhido destacado atrás. Toque e segure ou arraste na faixa para escolher um dia: os gráficos de condicionamento e bem-estar passam a ler aquele dia, e **{{label fitnessScreen.clearDay}}** devolve tudo ao normal. A página Calendário não tem esse seletor, e o cartão da semana tem o seu próprio seletor de semana, mês e períodos maiores. Os chips de esporte (ciclismo, corrida, natação) aparecem em Desempenho e Tendências. Até você escolher um, o Veloq usa o dos três que você mais fez ultimamente, ou você pode definir **{{label settings.primarySport}}** nas Configurações.

Puxe para baixo para pedir uma sincronização.

## A ideia principal: de quem é o número

Carga, condicionamento, fadiga e forma são do intervals.icu. O Veloq mostra como o intervals.icu fornece e não calcula nenhum deles:

- **Só intervals.icu.** Todo valor é do intervals.icu.
- **intervals.icu mais outras fontes** (arquivos, Garmin, as gravações do próprio celular). Condicionamento, fadiga e forma são os dias do intervals.icu. Uma atividade que o intervals.icu não tem fica sem carga e não soma nada a eles.
- **Sem intervals.icu.** Não há carga, condicionamento, fadiga nem forma. Totais, calendário, curvas, melhores esforços e bem-estar continuam lá.

[De quem é o número](../whose-number-it-is/) traz os detalhes e a lista curta do que você não recebe sem o intervals.icu.

## Duas coisas que valem a pena fazer primeiro

1. Abra o botão **{{label fitnessScreen.understandingMetrics}}** no gráfico. Ele diz o que são os valores e de onde vêm.
2. Confira os seus limiares. Eles vêm das suas fontes, e as suas zonas e o tempo em cada uma seguem esses limiares. [Limiares e perfil](../thresholds-and-profile/) diz de onde vem cada um.

## O detalhe

Quando quiser o método por trás de um número, as [páginas avançadas](../#the-detail) trazem a conta.
