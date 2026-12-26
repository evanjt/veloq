---
title: Sua primeira atividade
description: Iniciar uma gravação pelo feed, o que a tela mostra enquanto você se move e o que acontece com ela quando você para.
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

Você não precisa de relógio nem de sensor para gravar. O GPS do celular basta para uma caminhada, uma corrida ou um pedal, e a mesma tela registra um treino indoor ou uma partida de tênis.

## Começar

Toque no botão redondo da aba **{{label navigation.feed}}**. Ele abre **{{label recording.startActivity}}**.

{{walk feed-record}}

Escolha um esporte nos chips. Os últimos que você usou vêm primeiro, e **{{label recording.moreSports}}** mostra a lista completa. Um esporte pertence a um de três modos:

- **Com GPS** (distância, velocidade e um mapa).
- **Indoor** (um rolo, uma esteira, uma piscina): sem GPS, e os números vêm dos sensores, se você tiver.
- **Registrado à mão**: o botão de iniciar abre um formulário em vez de um relógio. A duração que você digita termina no momento em que você toca em **{{label recording.continue}}**, então a atividade começa essa duração antes.

Depois toque no botão de iniciar, que traz o nome do esporte que ele começa.

Se você não está conectado a nada, a tela de gravação pede que você entre primeiro. Uma biblioteca com login Garmin, só de arquivos ou o demo também podem gravar. Essas mantêm a atividade no celular, já que o Veloq não tem para onde enviá-la.

## Enquanto você se move

A tela mostra o relógio e os números do esporte, e um mapa numa atividade com GPS. Até você escolher outra coisa, os números são os que seus sensores pareados e a própria gravação conseguem preencher: velocidade ou ritmo, distância, tempo em movimento e subida, com frequência cardíaca, potência e cadência somadas quando um sensor as fornece. Toque e segure um número para mudar quais aparecem. Uma mudança feita numa atividade de ciclismo vale para o ciclismo, e as corridas mantêm a sua. Pausar, volta e finalizar ficam na mesma tela, e um bloqueio impede que o bolso encerre a sessão. Bloqueie o celular ou troque de app e a gravação continua. Toque em **{{label recording.returnToRecording}}** em qualquer tela para voltar a ela.

[GPS e pausa automática](../advanced/gps-and-auto-pause/) explica como a posição é filtrada e quando uma parada vira pausa.

## Quando você para

**{{label recording.reviewActivity}}** preenche um nome a partir da hora do dia e do esporte. Dê a ela um tipo e notas. Se você parou tarde numa trilha de GPS, toque em **{{label recording.trim}}** no mapa para cortar as pontas. Depois salve, retome ou descarte.

O Veloq salva primeiro no celular. Na primeira vez que um salvamento poderia ser enviado, ele pergunta **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** liga o envio automático, e **{{label recording.autoUploadQuestionKeep}}** deixa suas gravações no celular até você mandar uma por conta própria.

Quando o intervals.icu confirma um envio, o Veloq lê a atividade de volta e remove a própria gravação. O que fica é a atividade sincronizada na sua biblioteca, não uma segunda cópia.

## Se for interrompida

Uma gravação tem cópia de segurança enquanto roda. Se o celular reiniciar ou o sistema fechar o Veloq, abra a tela de gravação e ela oferece retomar. Veja [retomar uma gravação](../advanced/resuming-a-recording/).
