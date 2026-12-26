---
title: Como os insights são escolhidos
description: O que faz um cartão aparecer em Insights, como os cartões são ordenados entre si e por que alguns ficam de fora.
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights é uma lista curta. O Veloq olha a sua biblioteca atrás de coisas que valem ser ditas, descarta as que estão velhas ou mal sustentadas, ordena o que sobra e mostra as melhores. Tudo isso são regras no motor do app, rodando nos seus próprios dados. Nenhum modelo está envolvido e nada sai do celular.

{{diagram insight-is-chosen}}

## Filtros

Um cartão precisa passar por duas checagens antes de receber uma nota.

**Recente o bastante.** O fato por trás de um cartão precisa ter acontecido há pouco. A janela de um cartão é de {{fact insights.asked.activeWindowDays}} dias, a não ser que ele tenha a sua própria:

| Cartão                         | Janela                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------- |
| Um recorde recente de seção    | Os últimos {{fact insights.recentPrWindowDays}} dias                              |
| Uma seção que mudou            | Os últimos {{fact insights.sectionChangeWindowDays}} dias                         |
| Esta semana contra a anterior  | Esta semana                                                                       |
| Um recorde que você poderia bater | O condicionamento cruzou o ganho nos últimos {{fact insights.staleCrossingWindowDays}} dias |

Um recorde que você poderia bater é oferecido quando o seu condicionamento acabou de subir {{fact insights.staleMinGainPercent}} % acima do nível do dia em que você fez o recorde, e não estava tão acima {{fact insights.staleCrossingWindowDays}} dias atrás. O recorde tem no máximo {{fact insights.staleRecordMaxAgeDays}} dias, a seção foi feita pela última vez há pelo menos {{fact insights.staleThresholdDays}} dias, e a última leitura de eFTP ou de velocidade crítica tem no máximo {{fact insights.staleCrossingWindowDays}} dias. Um condicionamento que se firmou acima de um recorde antigo há muito tempo não é oferecido.

**Repetido o bastante.** Uma tendência precisa de esforços suficientes por trás para ser uma tendência. Uma tendência de frequência cardíaca num ritmo equivalente pega um esforço de cada atividade numa seção, e compara as suas últimas {{fact insights.efficiencyRecentBlock}} atividades ali com até {{fact insights.efficiencyBaselineBlock}} anteriores, nenhuma com mais de {{fact insights.efficiencyOldestDays}} dias. Ela precisa de {{fact insights.efficiencyComparisonActivities}} atividades para dar uma direção, e com menos atividades do que os dois blocos comportam, os blocos ficam menores. A página de uma seção desenha o período que você escolher no lugar. Um recorde que você poderia bater precisa de pelo menos {{fact insights.staleMinTraversals}} passagens anteriores, e um recorde recente de seção, de pelo menos {{fact insights.recentPrMinOutings}} saídas na seção.

## A nota

Cada cartão que passa recebe uma nota. Os termos se somam, e o maior é a prioridade do próprio cartão:

| Termo                   | O que dá                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Prioridade              | {{fact insights.priorityStep}} para cada degrau que a prioridade do cartão fica abaixo de seis, então a maior prioridade pontua mais |
| Confiança               | Até {{fact insights.confidenceWeight}}, na proporção dos esforços por trás do cartão                                      |
| Tipo de cartão          | Uma base por tipo, maior para um recorde de seção e uma tendência de frequência cardíaca, menor para uma semana contra a anterior |
| Especificidade          | Mais quando o cartão cita um número, um lugar e uma data que não seja agora, em qualquer idioma em que seja lido         |
| Contra você mesmo       | {{fact insights.temporalSelfBonus}} para um cartão que compara você com o seu próprio passado                             |
| Sinal                   | O máximo quando a variação fica entre meio e dois desvios padrão da sua própria dispersão, menos acima disso, nada abaixo |
| Relevância da seção     | Até {{fact insights.rankingWeight}}, para um cartão sobre uma seção que o motor avalia bem                                |

A confiança é o número de esforços dividido pelo número em que aquele tipo de cartão está o mais seguro que consegue, limitada a um. Esse número muda conforme o tipo de cartão, então uma tendência com dois esforços fica abaixo da mesma tendência com dez. Um cartão que não tem esforços para contar, como uma seção que foi recortada de novo, não recebe confiança nenhuma e é ordenado pela prioridade e pelo tipo.

### Relevância da seção

A relevância de uma seção mistura quatro coisas. A recência pesa mais: ela cai com os dias desde a última vez que a seção foi percorrida, com uma constante de tempo de uns seis meses. A melhora vem em seguida, a mediana dos seus últimos três esforços contra os três anteriores, sem contar nenhum com mais de {{fact routes.trendReachDays}} dias a mais que o mais recente, e a folha diz o mês até onde a comparação volta. A incomum é o quanto o seu último esforço está longe do seu habitual, e o engajamento é a frequência com que você percorre a seção em relação à seção que você mais percorre. A folha de um cartão de seção lista os quatro em **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} e {{label insights.ranking.engagement.label}}.

## O que fica

A lista guarda no máximo {{fact insights.maxTotal}} cartões. No máximo {{fact insights.maxPerCategory}} de um mesmo tipo ficam, com espaço para um terceiro recorde de seção. No máximo {{fact insights.sectionStories}} histórias de seção aparecem no total, e uma história sobre uma seção que um recorde recente ou uma história mais forte já cobre fica de fora. Se um tipo tem um declínio nas suas vagas e uma melhora esperando fora delas, a melhora toma o lugar do declínio.

## Vendo o que ficou de fora

Depois de cada sincronização, o Veloq guarda quais cartões a lista mostrou e quais deixou de fora, e a regra que deixou cada um de fora. Um cartão deixado de fora aparece no **{{label backgroundJobs.log.title}}** com a regra ao lado. Os cartões que foram mostrados são listados quando você liga as entradas silenciosas. Um backup leva essas linhas e sair da conta as limpa.

## Quando um cartão aparece

Alguns dos gatilhos são limiares simples:

- Marco de condicionamento: o seu FTP estimado sobe {{fact insights.ftpRiseWatts}} watts ou cai {{fact insights.ftpFallWatts}} em relação a uma leitura de 30 a 112 dias antes. O cartão leva a data do dia em que a leitura cruzou o limiar e sai depois de 28 dias. Na corrida e na natação, qualquer ganho além da zona morta do ritmo conta, ou uma perda de {{fact insights.paceFallPercent}} por cento.
- Recorde de seção: um novo melhor numa seção. A linha diz de quantos esforços ele é o mais rápido, e cita o mês e o ano do melhor que ele superou quando este foi feito há mais de um ano. Um recorde de rota precisa de três tentativas.
- Esta semana contra a anterior: a mudança chega a {{fact insights.volumeChangePercent}} por cento.
- Tendência de frequência cardíaca: precisa de uma mudança maior que {{fact insights.efficiencyMargins}} vezes o seu intervalo de 95 por cento, maior que {{fact insights.efficiencyChangePercent}} por cento da sua frequência cardíaca média, e de pelo menos {{fact insights.efficiencyMinHrChangeBpm}} bpm depois de arredondada. Ela só conta como nova quando uma atividade caiu na seção nos últimos {{fact insights.efficiencyNewClaimDays}} dias e a mesma mudança ainda não existia {{fact insights.efficiencyNewClaimDays}} dias antes. As tendências de frequência cardíaca são ordenadas pela força da evidência, para qualquer lado que apontem.
- Variabilidade da frequência cardíaca: lida nos últimos {{fact insights.hrvWindowDays}} dias, e sempre diz alguma coisa, inclusive que não há mudança clara.
- Força: um mês com pelo menos {{fact insights.strengthMinSets}} séries ponderadas. [Números de força](../strength-figures/) explica como um equilíbrio ou uma progressão é lido.

A folha de qualquer cartão tem **{{label insights.howCalculated}}**, que dá o método por trás daquele cartão.

{{walk insight-sheet}}
