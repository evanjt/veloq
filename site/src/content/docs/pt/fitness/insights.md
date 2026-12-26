---
title: A aba Insights
description: O que são os cartões do Insights, por que estes e não outros, e o que fazer quando um deles te surpreende.
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** é uma lista curta de coisas que vale saber sobre o seu treino esta semana. Não é um feed. Há poucos cartões, e cada um diz o que viu e mostra como chegou lá.

{{walk tab-insights}}

Tudo ali é calculado por regras fixas, no seu próprio celular. Não tem modelo chutando nada e nenhum servidor de olho em você. Uma regra dispara ou não dispara.

## No topo

O começo da lista mostra o seu treino planejado para hoje, ou para amanhã quando hoje não tem nenhum, e as suas próprias linhas de plano do dia. Embaixo do treino ele também conta os recordes de seção que você bateu esta semana. Sua forma e a zona dela estão na página Condicionamento e no Feed. Um selo pequeno **{{label insights.beta}}** no canto continua na aba, porque os cartões ainda estão sendo ajustados.

## Os cartões

Você verá alguns destes, dependendo do que fez:

- **Um recorde de seção:** um novo melhor numa seção que você pedalou ou correu pelo menos três vezes. A linha diz de quantos esforços ele é o mais rápido e cita o mês e o ano do melhor que ele superou, quando este foi feito há mais de um ano. Um recorde de rota também precisa de três tentativas.
- **Frequência cardíaca num ritmo equivalente:** numa seção que você faz com frequência, se a sua frequência cardíaca para o mesmo esforço mudou, comparando as suas últimas atividades ali com as anteriores. O cartão diz quais atividades comparou. Ele precisa de uma boa sequência de atividades para dizer a direção, e não diz nada quando a mudança é pequena.
- **O condicionamento subiu desde o seu recorde:** um recorde que você fez há algum tempo, num dia em que estava menos em forma do que hoje.
- **Um marco de condicionamento:** o seu FTP estimado, ou a sua velocidade crítica, mudou o bastante para valer a menção, comparado com uma leitura de 30 a 112 dias antes. O cartão leva a data do dia em que a leitura cruzou o limite e sai depois de 28 dias.
- **VFC:** como esta semana se compara com a anterior. Quando há leituras suficientes na semana, este cartão sempre dá uma resposta, e "sem mudança clara" é uma resposta justa.
- **Esta semana contra a anterior:** quando a diferença é grande o bastante para importar.
- **Uma tendência de seção ou um cartão de rota:** você está ficando mais rápido ou mais lento num trecho a que sempre volta.
- **Uma seção mudou:** o detector recortou, dividiu, juntou, desfez ou substituiu uma das suas seções nas últimas duas semanas, ou uma rota se fundiu a outra ou foi desfeita. O cartão diz o que mudou e, quando sabe, por quê, e abre essa entrada no histórico. Recortes minúsculos e primeiras detecções ficam de fora.
- **Equilíbrio e progressão de força:** veja [Força e o mapa muscular](../strength-and-the-muscle-map/).

## Por que estes

Nem todo cartão que dispara aparece. Cada um recebe uma nota por quão recente é, quantos esforços há por trás, se cita um número, um lugar e uma data, e se compara você com você mesmo. Os melhores poucos vencem, e nenhum tipo sozinho ocupa a lista. Num dia sem nada a dizer, aparecem poucos cartões. É de propósito.

Toque num cartão para ver o valor, o histórico e os dados que o sustentam. **{{label insights.howCalculated}}** mostra o método, e um cartão de seção mostra também os seus termos de classificação, como **{{label insights.ranking.recency.label}}** e **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** no cabeçalho explica a aba em que você está.

## Quatro subabas

**{{label insights.title}}** divide a aba com **{{label insights.strength}}** (quando a sua biblioteca tiver treino de força), **{{label trainingScreen.routes}}** e **{{label trainingScreen.sections}}** (enquanto a correspondência de rotas estiver ativa).

[Como os insights são escolhidos](../advanced/how-insights-are-chosen/) traz a pontuação.
