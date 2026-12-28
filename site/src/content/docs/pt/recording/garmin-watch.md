---
title: O relógio Garmin
description: Pôr a tela do Veloq num relógio Garmin, o plano que o relógio guarda, seguir um treino passo a passo e o que um iPhone pode fazer no lugar.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Um relógio Garmin pode seguir o seu plano com o Veloq. A tela do Veloq é um campo de dados nas telas de atividade do próprio relógio, então a Garmin grava a atividade como sempre faz. A parte do Veloq é o plano, os passos e as seções na tela. A ligação precisa de um celular Android. Se você tem um iPhone, pule para [No iPhone](#on-an-iphone).

O lado de musculação do relógio, com as séries e o descanso, está em [Treinos de força](../strength-workouts/). Não se repete aqui.

## Adicionar a tela

O Veloq não consegue adicionar a tela ao relógio nem começar uma atividade nele. Só o relógio consegue. Instale o campo pelo Garmin Connect. Um relógio guarda telas de dados para cada atividade, então adicione a tela do Veloq uma vez para cada esporte em que você a quiser:

1. No relógio, abra a atividade (Força, Corrida ou Bike) e as configurações dela.
2. Escolha Telas de dados e adicione uma tela.
3. Defina um dos campos dela como o campo do Veloq.
4. Comece a atividade e role até essa tela. Ela mostra Veloq, depois o seu plano.

Faça isso para Força, depois Corrida, depois Bike. Os nomes dos menus mudam um pouco de um modelo para outro, então confira no manual do seu relógio. Abra **{{label remoteLink.title}}**, depois **{{label garminWatch.title}}**, e um esporte aparece como configurado assim que a tela dele disser olá.

{{walk settings-linked-devices}}

## O que o relógio guarda

O relógio guarda as sessões e provas em aberto dos próximos {{fact recording.watchPlanDays}} dias, hoje incluído, até {{fact recording.watchPlanEntries}} entradas. As entradas com data vêm primeiro e as de qualquer dia por último. Notas e tempo de folga nunca vão.

O relógio tem a sua própria data. Sem celular por perto, as entradas de amanhã ainda viram as de hoje quando o dia vira, então a lista está certa de manhã.

O plano só vai para o relógio com **{{label garminWatch.watchPlan.switch}}** ligado. A página mostra o que o relógio confirmou, e se uma versão mais nova está esperando. Desligue a chave e o relógio descarta o que guardava.

## Seguir uma entrada

Abra uma atividade no relógio, depois o menu dela, e escolha **Plan**. A lista traz as entradas do esporte daquela atividade, as de hoje primeiro. Escolha uma e a tela segue os passos dela.

- Um passo por tempo corre no cronômetro da atividade, e um passo por distância pela distância. Um passo sem nenhum dos dois espera por você.
- LAP passa para o próximo passo. Num passo que espera, LAP é como ele termina.
- Pause a atividade e o relógio do passo para junto. A tela mostra Paused.
- O menu pode pular um passo, voltar um ou parar de seguir.

A Garmin grava a atividade. O Veloq não.

## Quando a atividade volta

O relógio grava na atividade a entrada que você seguiu. Quando a atividade chega ao Veloq ela é ligada a essa entrada, e a entrada aparece como feita. Se a entrada não for encontrada, ou se duas coincidirem, nada é ligado e a atividade fica sem par. Dê a atividade a uma entrada você mesmo, como [Treinos planejados](../planned-workouts/) descreve.

## Escolher as seções

**{{label garminWatch.sections.listTitle}}** na página **{{label garminWatch.title}}** lista as seções que o relógio guarda, cada uma com seu melhor tempo. Uma linha diz quando um melhor tempo mais novo espera para ir ao relógio. Cada linha tem **{{label garminWatch.sections.alwaysInclude}}** e **{{label garminWatch.sections.leaveOut}}**. Uma seção que você sempre inclui é enviada primeiro. Uma seção que você deixa de fora nunca é enviada. Toque na escolha de novo para devolver a seção ao Veloq. Suas escolhas ficam num backup e são apagadas ao sair da conta.

## Configurações

Três configurações ficam na página **{{label garminWatch.title}}**, em **{{label garminWatch.settings.title}}**. O relógio mostra **{{label garminWatch.settings.waiting}}** até confirmar cada uma.

- **{{label garminWatch.settings.show_sections}}** liga ou desliga as seções nas corridas.
- **{{label garminWatch.settings.buzz_finish}}** faz o relógio vibrar na chegada.
- **{{label garminWatch.settings.buzz_rest}}** faz o relógio vibrar quando um descanso termina.

Outras duas configurações ficam em outro lugar.

- **{{label garminWatch.watchPlan.switch}}** fica na página **{{label garminWatch.title}}** e envia o plano para o relógio.
- **{{label planReminder.vibrateSwitch}}** fica na página **{{label planReminder.pageTitle}}**. Faz o relógio vibrar a cada passo, e o celular também.

## Manter tudo em dia

**{{label garminWatch.watchPlan.updates}}.** É assim que funciona hoje: o relógio ouve o celular quando uma atividade está aberta. O Veloq não promete que uma tela do relógio deixada fechada seja atualizada.

<a id="on-an-iphone"></a>

## No iPhone

O plano não vai para a tela do Veloq no relógio, que precisa de um celular Android. Com a troca ligada, o intervals.icu pode enviar treinos para um relógio que ele suporta. Isso se configura no intervals.icu. A página **{{label planReminder.pageTitle}}** diz isso, e guarda a chave da troca.

{{walk settings-plan-exchange}}
