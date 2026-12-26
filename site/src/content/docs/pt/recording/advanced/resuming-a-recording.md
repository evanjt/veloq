---
title: Retomando uma gravação
description: Com que frequência uma gravação em andamento é salva, o que acontece quando o celular fecha o Veloq no meio do pedal e como a atividade volta.
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

Um celular pode fechar um app a qualquer momento: a economia de bateria, uma ligação, falta de memória. O Veloq vai anotando a gravação enquanto ela acontece, para que uma atividade não se perca quando isso acontece.

## O que é gravado, e quando

Enquanto você grava, o Veloq salva a atividade no celular:

- a cada {{fact recording.backupSeconds}} s,
- a cada mudança de estado, ou seja, uma pausa, uma retomada ou uma parada,
- a cada volta,
- e quando o app sai da tela.

O temporizador para quando a tela para. Fora do primeiro plano, cada lote de posições do serviço de localização grava o backup, e dentro de casa cada leitura de sensor faz isso. Assim, se o app for encerrado, você perde no máximo um intervalo da atividade, desde que as gravações cheguem. Se uma falhar, a tela de gravação avisa, porque daí em diante um encerramento perderia tudo desde a última gravação que chegou.

O intervalo é de {{fact recording.backupSeconds}} s porque o iOS dá ao app pouco tempo para terminar o trabalho depois que ele sai da tela.

{{diagram interrupted-ride-returns}}

## Como a atividade é oferecida de volta

Na próxima vez que você abrir a **tela de gravação**, e só nela, um cartão acima do mapa pergunta **{{label recording.resumePrevious}}** e diz quando a atividade começou e quanto tempo em movimento ela tinha. É um cartão e não um pop-up, então a tela continua utilizável enquanto você decide. Você pode escolher:

- **{{label recording.controls.resume}}**, que abre a atividade.
- **{{label recording.resumeLater}}**, que fecha a pergunta e mantém a atividade. A próxima abertura pergunta de novo.
- **{{label recording.discard}}**, que apaga o backup.

O Veloq só pergunta enquanto você está conectado e nenhuma outra gravação está em andamento. Um backup de uma atividade que a biblioteca já tem, o que significa que a atividade chegou a salvar antes de o app fechar, é apagado em vez de oferecido.

## Em que estado ela volta

Uma atividade volta **pausada**, e o tempo desde o último salvamento conta como tempo pausado, então a lacuna não entra no seu tempo em movimento. Dois casos são diferentes:

- Uma atividade que a **pausa automática** tinha pausado continua em pausa automática e retoma quando você sai, como teria feito.
- Quando o Android inicia o Veloq de novo só para entregar um lote de posições, uma atividade que estava gravando continua gravando. Você estava em movimento, e as posições trazem os próprios horários.

Tocar em Retomar continua a mesma atividade, com as mesmas voltas, os mesmos campos de dados e a rota que você estava seguindo.

## Avisando você fora do app

- **Android.** Se o sistema encerrou o processo, uma notificação no canal **{{label recording.interruptedNotice.channel}}** diz **{{label recording.interruptedNotice.title}}**, e tocar nela retoma a gravação.
- **iPhone.** A Live Activity é atualizada a cada {{fact recording.liveActivityRefreshSeconds}} s enquanto o Veloq está vivo. Se passam {{fact recording.liveActivityStaleSeconds}} s sem atualização, o cartão para o relógio. Numa atividade com GPS, cujas atualizações de localização mantêm o Veloq acordado, ele diz **{{label recording.interruptedNotice.card}}**. Numa atividade indoor, o Veloq pode ser suspenso num celular bloqueado enquanto grava, então o cartão diz **{{label recording.interruptedNotice.cardPaused}}** e diz só que as atualizações pararam. Um cartão de levantamento nunca diz que a gravação parou, já que o motor mantém o treino: ele guarda o exercício e a próxima série e descarta só a contagem regressiva do descanso. Um cartão que não dissesse nada mandaria você a um app que estava gravando o tempo todo, então a margem é larga.
- Depois que você para uma atividade num iPhone, o cartão mantém os valores finais na tela de bloqueio por até {{fact recording.liveActivityEndedMinutes}} minutos, com o texto **{{label recording.endedCard}}**.

## Sair da conta no meio do pedal

Uma atividade pertence ao atleta que a começou. Se você sair da conta durante uma, o Veloq a para e a guarda para esse atleta. Ela só é oferecida de novo depois que esse atleta entrar, nunca para outra conta.
