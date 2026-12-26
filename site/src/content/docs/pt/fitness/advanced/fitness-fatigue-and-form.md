---
title: Condicionamento, fadiga e forma
description: De onde vêm o condicionamento, a fadiga, a forma e a taxa de aumento, o que uma atividade soma a eles e como a forma é lida.
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Condicionamento, fadiga e forma são do intervals.icu. Ele os calcula a partir da carga de cada dia que ele tem, e o Veloq mostra cada dia como o intervals.icu o enviou. O Veloq não calcula nenhum deles no celular, então uma atividade que o intervals.icu não tem não soma nada, e uma biblioteca sem intervals.icu não tem condicionamento, fadiga nem forma.

## Duas médias móveis

Condicionamento e fadiga são uma média da carga diária que dá mais peso aos dias recentes do que aos antigos. A cada dia, a média se move em direção à carga daquele dia por uma fração da diferença:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

O condicionamento usa uma sequência longa de dias, então se move devagar. A fadiga usa uma sequência curta, então se move rápido. Os dias são os que o intervals.icu tem para cada data, e {{label thresholds.title}} os mostra. Sem eles, valem os padrões: {{fact fitness.defaultDays.fitness}} dias para o condicionamento e {{fact fitness.defaultDays.fatigue}} para a fadiga. Os dias não são definidos no Veloq.

A página de uma atividade mostra o que aquela atividade somou: a carga dela vezes o peso acima, para o condicionamento e para a fadiga na data dela. Uma sessão de força soma à fadiga e nada ao condicionamento. Uma atividade sem carga do intervals.icu não mostra fração.

A **taxa de aumento** é quanto o condicionamento mudou na última semana, como o intervals.icu a informa para o dia.

{{walk fitness-chart}}

## Forma

A forma é o condicionamento menos a fadiga, cada um arredondado antes, então os três números de um dia sempre fecham a conta. Em porcentagem, é essa diferença como fração do condicionamento arredondado. Um dia cujo condicionamento arredonda para zero não tem porcentagem.

| Forma                                                          | Zona                           |
| -------------------------------------------------------------- | ------------------------------ |
| Abaixo de {{fact form.edges.highRisk}}                         | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} até {{fact form.edges.optimal}}   | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} até {{fact form.edges.greyZone}}   | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} até {{fact form.edges.fresh}}     | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} e acima                              | {{label formZones.transition}} |

Os mesmos limites valem se a forma é lida como número ou como porcentagem. A escolha **{{label settings.formDisplay}}** nas configurações de {{label settings.display}} define qual: **{{label settings.formDisplayAuto}}** segue o seu perfil do intervals.icu, e lê como número quando não há perfil.

## De quem são as cargas

As cargas por trás de cada dia são do intervals.icu. Uma atividade que ele não tem (um arquivo, uma atividade da Garmin, uma gravação do celular) não tem carga, e o gráfico fica igual com ou sem ela. [De quem é o número](../../whose-number-it-is/) explica o que uma biblioteca sem intervals.icu ainda mostra.

Quando duas fontes informam o mesmo dia, [Qual valor vence](../../../sources/advanced/which-figure-wins/) diz qual delas o dia mostra.
