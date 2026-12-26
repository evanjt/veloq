---
title: Lendo condicionamento, fadiga e forma
description: O que as três linhas do gráfico de Condicionamento significam, como ler as zonas de forma e o que o calendário e o cartão da semana acrescentam.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

O gráfico {{label fitnessScreen.fitnessAndFatigue}} é a primeira coisa na página {{label fitnessScreen.places.fitness}}, e é o motivo pelo qual a maioria das pessoas abre o Veloq.

{{walk tab-fitness}}

## Os três números

- **Condicionamento** é a sua carga de treino em média sobre um período longo, {{fact fitness.defaultDays.fitness}} dias, a não ser que o intervals.icu diga outra coisa. Sobe devagar e cai devagar. É o que você construiu.
- **Fadiga** é a mesma carga em média sobre um período curto, {{fact fitness.defaultDays.fatigue}} dias. Dispara depois de uma semana pesada e cai depois de um descanso. É o que você está carregando.
- **Forma** é condicionamento menos fadiga. Positiva quer dizer que você carrega menos do que construiu. Negativa quer dizer que você está gastando da reserva.

Os três são do intervals.icu, calculados lá a partir das cargas que ele tem. O Veloq mostra como estão e não acrescenta nada, então uma atividade que o intervals.icu não tem não mexe em nenhum deles. Uma biblioteca sem intervals.icu não tem gráfico de condicionamento.

## As zonas

O gráfico de forma, embaixo das linhas, é sombreado em zonas:

- **{{label formZones.highRisk}}**, bem negativa: muita fadiga para o condicionamento que existe por trás.
- **{{label formZones.optimal}}**: a faixa em que o treino pesado costuma ser feito.
- **{{label formZones.greyZone}}**, perto de zero: nem cansado nem descansado.
- **{{label formZones.fresh}}**: descansado, pronto para competir.
- **{{label formZones.transition}}**: tão descansado que você provavelmente perdeu condicionamento.

Os limites exatos e a conta estão em [condicionamento, fadiga e forma](../advanced/fitness-fatigue-and-form/). São referências, não regras. Muita gente se sente bem no limite de uma zona e mal no meio de outra.

**{{label settings.formDisplay}}** nas configurações de {{label settings.display}} escolhe se a forma aparece como número ou como porcentagem do condicionamento. **{{label settings.formDisplayAuto}}** segue o seu perfil do intervals.icu, e mostra como número se você não tiver um.

## Lendo um dia

Arraste pelo gráfico para ler qualquer dia. A grade pequena embaixo do período é o seu último ano, um quadradinho por dia, e os quadradinhos coloridos são o período que você escolheu. Toque e segure ou arraste nela e a data, as atividades e o tempo em movimento do dia ocupam o lugar do período. Toque nessa linha e o dia abre. Se você fez mais de uma coisa naquele dia, você escolhe qual. O X traz o período de volta.

**{{label fitnessScreen.rampRate}}** é quanto o seu condicionamento mudou na última semana, como o intervals.icu informa. Uma subida íngreme é como as pessoas se machucam, então fique de olho depois de um bloco de semanas pesadas.

Toque em **{{label fitnessScreen.understandingMetrics}}** para ver os dias em vigor e de onde vêm os números. [De quem é o número](../whose-number-it-is/) explica por que isso importa.

## A página do calendário

**{{label fitnessScreen.places.calendar}}** dá outra visão das mesmas semanas:

- O **cartão da semana** compara esta semana, mês ou período maior com o período anterior equivalente: atividades, tempo, distância e carga. Ele não mostra seta a menos que os dois períodos estejam inteiros no seu celular.
- O **calendário de atividades** reúne até um ano de dias, coloridos pelo tempo total em movimento. Toque e arraste para ler condicionamento, fadiga, forma, sono e peso de um dia.
- A **comparação de anos** coloca este ano ao lado do anterior, mês a mês.

Se uma mensagem disser que parte do período ainda não foi baixada, toque nela e a folha de histórico deixa você buscar o resto.
