---
title: Lendo uma seção
description: O que significam os tempos na página de uma seção, e por que alguns são marcados como estimativa.
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

A página de uma seção é uma lista de todas as vezes que você a cruzou, em ordem.

## Como um tempo é tomado

O Veloq traça uma linha atravessando a estrada no início da seção e outra no fim. O seu tempo é quanto você levou entre as duas. Não importa onde o seu aparelho registrou um ponto, porque o cruzamento é calculado entre os dois pontos de cada lado da linha. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Se você começou a gravar alguns metros depois ou parou alguns metros antes, o Veloq soma o trecho que faltou na velocidade que você tinha naquela ponta. Quando precisou somar {{fact sections.estimatedFromMetres}} metros ou mais, o tempo é marcado como **{{label sections.estimated}}** na lista de voltas. Menos que isso está dentro do ruído de um cruzamento, então o tempo continua normal.

{{gallery section-lap-list estimated-lap}}

Uma atividade que nunca chegou perto o bastante de uma linha não tem tempo. Ela ainda conta como passagem, mas não entra no ranking.

## Onde começa e termina

Quando muitas das suas atividades começam ou terminam numa ponta da seção, a página diz isso: quantas das atividades naquele trecho começam ou terminam ali, e quantas seguem adiante, com a seção além a um toque. Uma seção termina num lugar assim só enquanto tráfego suficiente continua, então uma linha mais longa pode vir quando mais dele continuar. [Como as seções são encontradas](../advanced/how-sections-are-found/) explica a regra. Uma ponta sem motivo registrado não mostra linha, e o mesmo vale para uma seção que você nomeou, fixou ou desenhou à mão, até que uma detecção posterior guarde um.

## Melhores esforços

A página lista os {{fact sections.bestEfforts}} esforços mais rápidos de cada sentido. Percorrer a seção no outro sentido é uma lista separada, porque subir e descer não é a mesma ladeira.

{{walk section-best-efforts}}

## A tendência

A tendência diz como os esforços mais recentes se comparam com os anteriores. Com seis ou mais esforços, ela compara a mediana dos três últimos com a mediana dos três anteriores. Com três a cinco, compara o último com o primeiro. Com menos de três, não diz nada, porque dois pontos não são uma tendência. <!-- figure: the sentence counts efforts, not a constant -->

A página lê os esforços do período que você escolheu, e a frase nomeia o mês do esforço mais antigo que ela comparou, como "de volta a dezembro de 2025". O cartão da seção em Insights conta para trás do mesmo jeito, mas para em {{fact routes.trendReachDays}} dias antes do último esforço, então uma seção muito pedalada anos atrás e uma vez neste mês não é chamada de mais rápida por causa desses anos.

## Pequenos redesenhos

De vez em quando o detector redesenha a linha de uma seção e o terreno quase não se move. O histórico não lista cada um desses. Ele dobra uma sequência deles em uma linha apagada que dá as datas que a sequência abrange, conta os redesenhos e diz que o terreno é o mesmo. Ele só conta os redesenhos que moveram o terreno ou uma ponta.

## Confiança

Cada seção tem uma pontuação de confiança, calculada a partir de quantas outras atividades ficam sobre a linha dela, e quão perto. Mais atividades sobre a linha, mais perto dela, aumentam a pontuação.
