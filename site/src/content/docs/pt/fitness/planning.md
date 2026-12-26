---
title: Planejando o seu treino
description: Planeje esta semana ou qualquer outra, olhe para trás, atribua o que você fez ao que planejou e receba um lembrete toda manhã. Sem precisar de conta no intervals.icu.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Um plano no Veloq é seu. Escreva-o no celular, mude-o quando a semana desandar e ponha o que você fez ao lado do que pretendia fazer. Tudo funciona sem conta no intervals.icu. Se você tiver uma, ele também pode ser mantido em sincronia, o que é uma escolha que você faz depois e fica para o final.

## A sua primeira semana

Abra a aba Condicionamento e vá para a página Calendário. O cartão **{{label weekPlan.title}}** é a semana. Toque em **{{label weekPlan.add}}** num dia, digamos terça, e digite o que você planeja, como "Corrida leve, 45 minutos". Isso basta. Esporte, tempo e o resto ficam em **{{label weekPlan.more}}** para quando você quiser.

{{walk fitness-plan}}

A tela **{{label plan.title}}** é a mesma semana em tamanho cheio. Os dois caminhos até ela, os três números no topo e o que cada linha significa estão em [a tela Plano](../the-plan-screen/).

## Uma semana normal

A maioria das semanas é a anterior com mudanças. **{{label weekPlan.copy}}** traz as linhas de uma semana anterior, ou o que você realmente fez nela. Mantenha pressionada uma entrada para movê-la para amanhã, para a próxima semana ou para qualquer dia. Em **{{label weekPlan.more}}**, **{{label weekPlan.repeats}}** transforma uma corrida ou uma natação numa série que se repete toda semana ou a cada duas semanas.

O tempo de folga tem o seu próprio tipo de entrada, com um primeiro e um último dia, ou sem último dia enquanto ainda está em andamento. Uma semana também pode guardar uma nota e metas de tempo, distância ou carga. Uma meta é um número que você escreveu. O Veloq não calcula nada para ela e não preenche nada.

## Voltar, e olhar à frente

Qualquer semana abre, passada ou por vir, sem limite de anos. Passe de uma em uma com **{{label weekPlan.previousWeek}}** e **{{label weekPlan.nextWeek}}**, ou abra **{{label plan.weeks.switchWeeks}}** para ver as semanas como uma lista. Uma semana do mês passado ou de anos atrás não custa mais para abrir do que esta.

Em Semanas, **{{label plan.weeks.select}}** marca semanas para **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** ou guardar como plano.

## Uma prova e as semanas até ela

**{{label weekPlan.addRace}}** põe uma prova num dia, com uma letra para o quanto ela importa. Toque nela para abrir a folha própria dela, que conta os dias que faltam. **{{label plan.race.weeksBefore}}** abre Semanas com a prova no pé, de modo que a preparação fique acima dela.

## Treinos e planos salvos

**{{label planLibrary.title}}**, no menu no topo da tela Plano, guarda os treinos que você usa de novo, como uma série de natação ou um dia de perna, e planos. Um plano é uma sequência de semanas sem datas. **{{label planLibrary.beginPlan}}** começa um numa segunda-feira, ou o termina numa prova que já está no seu plano, de modo que uma preparação de oito semanas acabe na semana da prova. Usar um plano só acrescenta. Ele nunca muda uma semana que você já escreveu.

**{{label planLibrary.addFromFile}}** lê um arquivo de treino FIT, ZWO, MRC ou ERG e o mostra antes de gravar qualquer coisa.

## Mandar o plano para fora

**{{label plan.share.title}}**, no menu no topo, grava os dias que você escolher como um arquivo de calendário ou uma planilha. As entradas sem dia ficam só na planilha.

## Atribuir o que você fez

O Veloq nunca escolhe a atividade de uma entrada. Uma entrada só é respondida por uma atividade quando você diz, ou quando você começou a gravação a partir daquela entrada. Nada é pareado só pelo dia ou pelo esporte.

Você pode dizer isso em quatro lugares:

- A partir de uma entrada: abra o dia dela e escolha **{{label weekPlan.chooseActivity}}**.
- A partir de uma atividade: o menu dela tem **{{label weekPlan.planRow}}**, onde você a adiciona a uma entrada, muda a entrada dela ou começa uma nova entrada a partir dela.
- Depois de uma gravação: a revisão tem uma linha **{{label recording.plan.row}}**.
- Várias de uma vez: **{{label weekPlan.assignTitle}}**, no menu no topo da tela Plano, lista as sessões e provas passadas que nada responde. Onde uma atividade do mesmo esporte foi feita naquele dia a linha a nomeia, mas toda caixa começa vazia. Marque o que está certo e toque em **{{label weekPlan.assignButton}}**. O lote é uma só alteração com um só Desfazer.

Uma entrada passada que nada responde mostra um traço sob feito. Ela nunca é chamada de perdida.

## O lembrete da manhã

Na página **{{label planReminder.pageTitle}}** nas Configurações, **{{label planReminder.switch}}** fica desligado até você ligar. Depois de ligado, ele nomeia as sessões e provas planejadas para o dia. Um dia sem nada planejado não recebe lembrete.

O celular guarda os próximos 14 dias de lembretes. Se você não abrir o Veloq por 14 dias, eles param até você abri-lo de novo. A página diz isso sob a chave. Os lembretes são um só canal, **{{label planReminder.channelName}}**, então o som e a configuração da tela de bloqueio dele são seus para mudar nas configurações do próprio celular.

{{walk settings-plan-exchange}}

## Na tela inicial

O widget Plano mostra hoje e, num widget médio, os próximos dois dias. Toque numa linha e o Plano abre naquele dia. Como configurá-lo está em [widgets e atalhos](../../recording/widgets-and-shortcuts/).

## Com o intervals.icu

Com uma conta no intervals.icu, os treinos do seu calendário aparecem na mesma semana que os seus. Você pode mover ou mudar um só no Veloq. Manter as suas próprias entradas em sincronia com o intervals.icu é uma chave na página **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, desligada até você ligar. As duas coisas estão em [a tela Plano](../the-plan-screen/) e em [trocar planos](../../sources/exchanging-plans/).

Sem conta o plano é exatamente o mesmo, só que não há treinos recebidos para mostrar.
