---
title: Notificações
description: As mensagens que o Veloq pode enviar, como ativá-las e quais delas não precisam de nada de um servidor.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

O Veloq publica alguns tipos de notificação. A maioria pode ficar desligada, e várias não precisam de nada de nós.

## Ativar as notificações de atividade

Abra **{{label navigation.settings}}** e depois **{{label notifications.settings.title}}**, em **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Escolha **{{label notifications.settings.enable}}**. Com uma fonte que envia push, o aviso de privacidade vem primeiro e o celular pede a própria permissão depois. Mais seis chaves, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** e **{{label notifications.settings.strengthSession}}**, escolhem quais descobertas merecem uma mensagem. Um tipo desligado volta à entrada simples da atividade.

Mais rápido e mais lento que o normal comparam a atividade com os três esforços anteriores na mesma rota ou seção, no mesmo sentido. Um esforço com mais de {{fact routes.trendReachDays}} dias a mais que a atividade não conta, então uma atividade depois de uma longa pausa, com menos de três esforços para comparar, não envia essa mensagem.

As notificações precisam de um login no intervals.icu feito com OAuth, ou de uma conexão Garmin. Uma chave de API pessoal, uma biblioteca só de arquivos e o demo não têm nenhum dos dois, e a tela diz qual é o seu caso.

## As que não precisam de chave

Essas precisam só da permissão do próprio celular, e nenhum servidor participa:

- **Gravação em andamento.** A notificação no Android, ou a Atividade ao Vivo no iPhone, enquanto você grava. Toque nela para voltar à gravação. No Android, uma atividade tem Pausar, Volta e Finalizar, e um treino de força tem Finalizar, que o encerra e abre a revisão.
- **Gravação interrompida.** Se o Android fechar o Veloq durante uma atividade, uma notificação oferece retomá-la.
- **Fim do descanso.** Num treino de força, quando um descanso termina, com a próxima série.
- **Planejado para hoje.** O lembrete diário do plano, desligado até você ligá-lo em **{{label planReminder.switch}}** na página **{{label planReminder.pageTitle}}**. Ele nomeia as sessões e provas planejadas para o dia e não diz nada num dia vazio. O celular guarda os próximos 14 dias deles, então se você não abrir o Veloq por 14 dias eles param até você abrir. Ele chega pelo canal **{{label planReminder.channelName}}**. Mais em [planejando o seu treino](../../fitness/planning/).

## O que é enviado para criar uma

Numa notificação de atividade, o token de push do celular, seu id de atleta e uma chave criada pelo celular ficam guardados no nosso servidor por tempo limitado, e o push leva o tipo do evento e os ids lacrados com essa chave, nunca a frase. As empresas que entregam a mensagem veem que uma foi enviada, não para quem nem sobre qual atividade. A frase é montada no celular a partir da sua própria biblioteca. [Notificações e o que elas enviam](../advanced/notification-payloads/) traz o relato completo.
