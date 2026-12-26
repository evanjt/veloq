---
title: Condicionamento em cinco minutos
description: A aba Condicionamento, suas quatro páginas e a ideia que explica de quem é o número que você está vendo.
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

A aba **{{label navigation.fitness}}** é onde moram os números sobre _você_, em vez dos números de uma atividade. Quão em forma você está, quão cansado, como seus melhores esforços se comparam, quais são seus limiares.

{{walk tab-fitness}}

## Quatro páginas

Deslize para o lado ou toque no nome no topo.

- **{{label fitnessScreen.places.fitness}}** reúne o gráfico {{label fitnessScreen.fitnessAndFatigue}} e as suas tendências de bem-estar. [Condicionamento, fadiga e forma](../fitness-fatigue-and-form/) explica como ler.
- **{{label fitnessScreen.places.calendar}}** é o seu próprio plano para a semana, o cartão da semana e um ano de dias coloridos pelo tempo que você se moveu. [A tela Plano](../the-plan-screen/) trata do plano.
- **{{label fitnessScreen.places.performance}}** é a sua curva de potência ou ritmo. [Curvas e melhores esforços](../curves-and-best-efforts/) trata dela.
- **{{label fitnessScreen.places.trends}}** é o que você tem feito: o seu {{label fitnessScreen.volume}} no período, as zonas de treino e este ano contra o anterior.

Sem intervals.icu e sem fonte de bem-estar não há condicionamento a mostrar, então a aba abre em **{{label fitnessScreen.places.calendar}}**, que tem os seus próprios totais.

Um seletor de período (de uma semana a um ano) define o intervalo de Condicionamento, Desempenho e Tendências ao mesmo tempo. Na página Condicionamento o seletor fica sobre uma faixa com os dias do ano, um bloco para cada, sombreado pelo tempo que você se moveu, com o período escolhido destacado atrás. Toque e segure ou arraste na faixa para escolher um dia: os gráficos de condicionamento e bem-estar passam a ler aquele dia, e **{{label fitnessScreen.clearDay}}** devolve tudo ao normal. A página Calendário tem fixados o mesmo seletor e a mesma faixa, então um dia escolhido em qualquer uma das duas páginas é o que as duas mostram. O cartão da semana tem um seletor próprio de semana, mês e períodos maiores. Desempenho tem uma linha de três ícones de esporte (ciclismo, corrida e natação) e nomeia o que você escolhe. Até você escolher um, o Veloq usa o dos três que você mais fez ultimamente, ou você pode definir **{{label settings.primarySport}}** nas Configurações. Tendências tem um ícone para cada tipo de esporte que você já fez. Toque em quantos quiser, ou em nenhum para contar todos. Escolher ciclismo, corrida ou natação ali leva Desempenho à mesma curva. Um esporte sem curva, como uma sessão de academia, deixa Desempenho onde estava.

O cartão **{{label fitnessScreen.volume}}** desenha uma barra por dia para uma semana ou um mês, e uma barra por semana, de segunda a domingo, para qualquer período maior. Cada barra é empilhada por esporte na cor desse esporte, então uma semana de pedal e corrida seguidos mostra os dois. Escolha um esporte na linha acima e só as barras dele ficam, com a escala redesenhada para caber. Os dois números sobre as barras são a média por dia ou por semana e o total do período. A média conta só as barras que já terminaram, então a que ainda corre é desenhada em contorno e fica de fora. Toque ou arraste sobre uma barra para pôr as datas e os valores dela nos mesmos dois lugares. **{{label stats.hours}}**, **{{label activity.distance}}** ou **{{label metrics.load}}** é uma escolha para a página, e a comparação de anos a segue. A força não tem distância, então esse par ganha um gráfico vazio que diz isso.

## O seu plano da semana

A página **{{label fitnessScreen.places.calendar}}** tem o cartão **{{label weekPlan.title}}**, abaixo do cartão da semana até você reordená-los. É o plano que você escreve para a semana, em oito linhas: de segunda a domingo, depois **{{label weekPlan.anyDay}}**. Cada linha tem uma linha de altura, vazia ou cheia, então o cartão nunca muda de altura quando os dados chegam. Ele guarda o plano e nada mais. O que você fez está no cartão da semana logo abaixo e na página Condicionamento. Planejar adiante, voltar atrás e atribuir o que você fez estão em [planejar o seu treino](../planning/).

{{walk fitness-calendar}}

- Toque numa linha com uma entrada para abrir o dia dela.
- Toque numa linha vazia para adicionar uma entrada àquele dia.
- Use as setas no topo para passar a outra semana.
- **{{label plan.open}}**, no pé, abre a [tela Plano](../the-plan-screen/) na semana que o cartão mostra, com o que você planejou ao lado do que fez.

O plano fica guardado no seu celular e no backup dele. Funciona sem conta no intervals.icu, e uma biblioteca do Veloq só com arquivos, Garmin ou uma fonte de saúde tem um plano do mesmo jeito.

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
