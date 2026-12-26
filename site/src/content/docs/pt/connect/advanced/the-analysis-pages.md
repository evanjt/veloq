---
title: As páginas de análise
description: O que Volume, Curvas, Zonas, Períodos e Explorar calculam num computador, e os limites e regras por trás de cada número.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---
As páginas de análise ficam no grupo **{{label connectPage.nav.analysis}}** da barra lateral. Elas leem a mesma biblioteca do celular e acrescentam as escolhas que uma tela larga permite: qualquer período, vários esportes de uma vez, e cada escolha guardada no endereço da página, então um favorito ou um link copiado reabre o mesmo gráfico.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** é uma semana, um mês ou um ano. **{{label connectPage.volume.measureLabel}}** é tempo, distância, ganho de altimetria, carga ou a contagem de atividades. **{{label connectPage.volume.viewLabel}}** são os totais de cada intervalo, ou **{{label connectPage.volume.view.cumulative}}**, que corre ao longo do ano. Atividades sem carga registrada são contadas à parte, então um total de carga nunca é lido como se elas valessem zero.

## Curvas

Uma curva é o melhor número que você teve em cada duração, para um esporte por vez: potência para ciclismo, ritmo para corrida e natação, e frequência cardíaca para ciclismo e corrida. Uma curva de ritmo de corrida pode ser **{{label connectPage.curves.gap}}**.

Um gráfico comporta até {{fact link.curveWindows}} janelas, cada uma um período, então este ano pode ficar sobre o {{label connectPage.curves.lastYearSameDates}} do ano passado. Uma janela sem nenhum esforço avisa isso em vez de desenhar uma linha reta.

## Zonas

**{{label connectPage.zones.kind}}** é potência ou frequência cardíaca. As zonas de potência existem só para ciclismo, e todos os outros esportes são lidos por frequência cardíaca. O tempo em cada zona é agrupado por semana ou mês e mostrado como tempo ou como proporção. As zonas são as das Configurações, então mudar um limiar muda o que esta página conta. [Limiares e zonas](../../../fitness/advanced/thresholds-and-zones/) diz de onde elas vêm.

## Períodos

Dois períodos lado a lado, **{{label connectPage.periods.a}}** e **{{label connectPage.periods.b}}**, com o total de cada número e a variação entre eles. **{{label connectPage.periods.swap}}** troca um pelo outro.

Os painéis de tempo em zona e de curva leem um esporte, escolhido acima deles e guardado no endereço. A página abre no esporte com mais tempo somando os dois períodos. O ciclismo é lido por potência. Corrida e natação são lidas por frequência cardíaca nas zonas e por ritmo na curva.

Uma marca só é desenhada quando a variação passa de uma margem que pertence ao número: condicionamento e fadiga precisam variar mais de um ponto, e a forma o dobro disso, já que a forma é a diferença entre os dois. A porcentagem é a variação sobre o total anterior, arredondada para um número inteiro, e fica de fora quando o total anterior é zero.

Fadiga, forma, altimetria e carga não ganham bom nem ruim, porque um número maior não é nem uma coisa nem outra. Condicionamento e as horas, atividades e distância de uma semana ganham.

Quando algum dos períodos não está todo no celular, a página diz **{{label connectPage.periods.partial}}** O total do que o celular guarda não é o total do período, então uma variação contra ele seria uma variação que você nunca fez.

## Explorar

**{{label connectPage.explore.xAxis}}** e **{{label connectPage.explore.yAxis}}** aceitam cada um dos treze números, e o eixo horizontal pode ser a **{{label connectPage.explore.figure.date}}**, que desenha um número ao longo do tempo. A leitura traz as {{fact link.exploreMostActivities}} atividades mais recentes do período, então um período largo numa biblioteca grande desenha as mais novas.

A linha é um ajuste de mínimos quadrados ordinários, `y = a + bx`. A dispersão ao lado dela mostra o quanto os pontos se afastam da linha: a raiz quadrada da soma dos quadrados das distâncias dividida pelo número de pontos menos dois. Uma linha por um único par se ajusta a eles com exatidão, então a dispersão é zero. Nenhuma linha é desenhada para um único ponto, ou quando todos os pontos têm o mesmo valor horizontal.

Três dos números vêm do intervals.icu, e o Veloq não calcula nenhum deles: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** e **{{label connectPage.explore.figure.decoupling}}**. Uma atividade que o intervals.icu não tem fica em branco nos três, não zero.
