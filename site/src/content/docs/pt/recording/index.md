---
title: Gravação
description: Como o Veloq grava uma atividade no celular, o que ele faz quando algo dá errado e o que envia para fora do app.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

O Veloq grava atividades no próprio celular: uma trilha de GPS ao ar livre, sensores em ambiente fechado, um registro série a série na musculação. Nada precisa de uma conta nossa, e uma gravação só vai para onde você mandar.

## Comece aqui

- [Sua primeira atividade](your-first-activity/): iniciar, se mexer, parar, salvar.
- [Sensores](sensors/): parear uma cinta, um medidor de potência ou um sensor de cadência.
- [Treinos planejados e rotas](planned-workouts/): começar pelo seu calendário e seguir uma rota salva.
- [Treinos de força](strength-workouts/): séries, descanso, barras e anilhas.
- [O relógio Garmin](garmin-watch/): a tela do Veloq num relógio, o plano que ele guarda e seguir um treino.
- [Widgets e atalhos](widgets-and-shortcuts/): widgets da tela inicial e formas de entrar com um toque.
- [Notificações](notifications/): o que o Veloq publica e o que ele precisa para isso.

## Os detalhes

Para quando você quiser saber como funciona por dentro.

- [GPS e pausa automática](advanced/gps-and-auto-pause/)
- [Retomar uma gravação](advanced/resuming-a-recording/)
- [Descanso e anilhas](advanced/rest-and-plates/)
- [Notificações e o que elas enviam](advanced/notification-payloads/)
- [Limites](advanced/limits/)
