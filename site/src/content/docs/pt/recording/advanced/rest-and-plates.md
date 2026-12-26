---
title: Descanso e anilhas
description: Os números por trás do descanso entre as séries e de como o Veloq monta um peso na barra.
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Esta página trata dos números por trás de duas coisas num treino de força ao vivo: o descanso entre as séries e as anilhas na barra.

## Descanso

### Definindo um

O descanso fica **desligado** até você defini-lo. Para um exercício, ou um grupo de exercícios, o menu oferece {{fact recording.restPresetsSeconds}} segundos, onde 0 é desligado. Um valor guardado que não está na lista é acrescentado a ela. Enquanto um descanso corre, você pode mudá-lo em passos de 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Um descanso padrão fica em **{{label recording.settings}}**, **{{label strength.equipment.group}}**, e é dado a cada exercício quando você o adiciona.

### Descanso lido de um treino antigo

Quando você parte de uma sessão anterior, o Veloq calcula o descanso que você tirou a partir das pausas que consegue ver entre as suas séries. Ele pega a **mediana**, arredonda para um passo de {{fact recording.inferredRestStepSeconds}} s e a mantém entre {{fact recording.inferredRestSeconds.min}} e {{fact recording.inferredRestSeconds.max}} s. Sem nenhuma pausa para ler, deixa o descanso sem definir.

Dois exercícios feitos em sequência, com mediana de descanso entre eles abaixo de {{fact recording.supersetRestSeconds}} s, voltam como uma **superssérie** em vez de dois exercícios separados.

### Exercícios agrupados

Exercícios numa superssérie ou num circuito se alternam série a série. O descanso espera o fim da rodada, não vem entre os exercícios dentro dela.

### Um treino esquecido

Se passam {{fact recording.forgottenHours}} horas desde o mais recente entre o início, a última série marcada e o começo de um descanso, o Veloq para o treino nesse momento mais recente, para que um treino deixado rodando não grave um dia inteiro. Ele se salva sozinho {{fact recording.assumedSaveHours}} horas depois desse momento, nunca enquanto o resumo dele está na tela.

### O alerta de descanso

O fim de um descanso é uma notificação agendada comum, com o título **{{label strength.nowBar.restOver}}** e o som padrão do sistema. Enquanto o app está vivo, um temporizador apresenta o alerta por conta própria no lugar do agendado. É preciso que as notificações estejam permitidas. O alerta some quando a próxima série começa e quando o treino é terminado, salvo ou descartado.

O sistema decide o momento exato em que entrega uma notificação agendada, e o Android pode entregar uma com atraso. O Veloq mediu isso só num emulador, não num celular, então trate o alerta como um aviso e não como um cronômetro.

## Anilhas

Você lista o que tem em **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: suas **{{label strength.equipment.bars}}**, suas **{{label strength.equipment.plates}}** e seus **{{label strength.equipment.fixed}}**. A visão de foco então desenha as anilhas de cada lado da barra.

### Passos

Um toque num peso o move em um passo: 2 kg para halteres e kettlebells, 2,5 kg para todo o resto, ou 5 lb se você usa libras. Uma repetição avança de 1 em 1, e uma sustentação de 5 em 5 segundos. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Como um peso é montado

O Veloq escolhe, nesta ordem:

{{diagram plates-are-chosen}}

1. **Uma peça fixa.** Se você tem um haltere ou uma kettlebell com esse peso, ele é usado sem anilhas. Um exercício de haltere com as duas mãos precisa de dois, e um exercício de um lado só ou de kettlebell precisa de um.
2. **Uma barra do tipo do próprio exercício.** Um exercício de barra livre usa primeiro a sua barra olímpica, a mais leve primeiro, e a barra W só quando nenhuma barra olímpica consegue montar o peso. Um exercício com nome de barra W faz o contrário. Um exercício de haltere usa um cabo de haltere. A visão de foco nomeia a barra e o peso dela.
3. **O menor número de anilhas.** Entre as formas de montar o mesmo peso numa barra, ele escolhe a que tem menos anilhas, e entre elas a que tem as anilhas mais pesadas mais perto da barra.

As anilhas são contadas para todos os lados carregados ao mesmo tempo. Dois halteres têm dois cabos e quatro lados, então uma anilha de que você tem quatro é uma em cada lado, e um par de anilhas é uma por lado de uma barra só.

Um peso é comparado em microgramas inteiros, com tolerância de {{fact recording.plateToleranceGrams}} g. Isso é largo o bastante para que um peso digitado em libras e convertido caia nas anilhas que o formam, e estreito o bastante para que nenhuma anilha de verdade seja confundida com outra.

### Um peso que não dá para montar

Se a configuração não consegue montar o peso, o Veloq não o arredonda. A visão de foco diz isso e nomeia o peso mais próximo abaixo e o mais próximo acima que as suas anilhas conseguem montar, ou o único que existe se houver só um lado.

Em **{{label strength.equipment.title}}** você também pode **{{label strength.equipment.share}}** a sua configuração, **{{label strength.equipment.import}}** uma e **{{label strength.equipment.clear}}**. Uma importação substitui a configuração que você tem.
