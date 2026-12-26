---
title: Treinos de força
description: Gravar uma sessão de musculação série a série, descansar entre as séries, configurar suas barras e anilhas e levar treinos para dentro e para fora.
sidebar:
  order: 5
translatedFrom: 293ee422a3fcd97ba6088113f3413868aa12a199
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A workout is finished with a name, a rating and an option to save it as a workout, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
---

Uma sessão de força é gravada série a série, não como um relógio e um mapa. O Veloq guarda o peso, as repetições e o descanso de cada série, e a frequência cardíaca se houver um sensor pareado.

## Começar

Abra **{{label recording.startActivity}}**, escolha Weight Training e inicie. A tela inicial oferece:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, quando seu calendário tem um treino de força para hoje.
- **{{label strength.recorder.logPast}}**, um formulário para uma sessão que você não gravou ao vivo.
- **{{label strength.recorder.import}}**, para um arquivo de treino.
- Uma lista dos seus treinos recentes, para começar de novo. Duas sessões com os mesmos exercícios contam como uma entrada.
- **{{label strength.recorder.savedWorkouts}}** e **{{label strength.recorder.removedWorkouts}}**, que você pode restaurar. Um treino salvo pode ser iniciado e compartilhado pelo celular. Renomear ou excluir um é feito no navegador vinculado, não no celular.

{{gallery strength-start history}}

## Durante o treino

Cada exercício tem uma linha por série: o peso, as repetições e um visto. Toque num número para digitá-lo e toque no visto quando a série terminar. Uma mudança numa série passa para as séries abaixo que tinham o mesmo valor. O menu de uma série a marca como aquecimento, como lado esquerdo ou direito, ou a faz em seguida. O menu de um exercício define o descanso dele, o remove ou o agrupa com o de cima ou o de baixo.

Dois exercícios agrupados formam uma **{{label strength.recorder.superset}}**, e três ou mais, um **{{label strength.recorder.circuit}}**. Eles se alternam série a série, e o descanso espera o fim da rodada.

Um exercício que você adiciona traz as séries da última sessão que o teve, marcadas com há quanto tempo foi, para você partir do que fez. Um exercício novo para você começa com uma série em branco.

{{gallery strength-live-workout mid-set}}

A barra na parte de baixo nomeia a série em andamento. Durante um descanso ela conta regressivamente, com um botão para alongar ou encurtar o descanso e outro para iniciar a próxima série.

Quando você encerra uma série, a folha dela mostra a contagem que você fez e faz uma contagem regressiva no botão de confirmar a partir de {{fact recording.setConfirmSeconds}}. Deixe quieto e a contagem é confirmada quando a regressiva chega a zero. Um toque na folha para a regressiva, e a série espera você confirmá-la.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** mostra uma série por vez em letras grandes, com a contagem do descanso e os músculos trabalhados. O botão de recolher no canto de baixo, ou Voltar, retorna ao treino completo com a mesma série em andamento.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

No Android, um relógio Garmin com o campo de dados do Veloq acompanha o treino com você. Ele recebe o plano quando o treino começa e depois de cada mudança que você faz no celular, e um toque de volta no relógio marca a série aqui também. Uma pequena marca de relógio no cabeçalho diz se o relógio está conectado, ainda esperando o plano ou sem responder. **{{label strength.watch.undo}}** desfaz o último toque do relógio e leva o relógio de volta junto. Sem relógio, nada muda. Uma série que o relógio envia atrasada ainda conta: ela entra no treino mesmo depois de você parar ou finalizar no celular, e um treino que você descarta aqui fica fora de vista por {{fact recording.watchKeepDays}} dias, caso o relógio ainda tenha algo a dizer.

Para continuar ouvindo o relógio com o celular bloqueado, o Android precisa que o Veloq tenha acesso a dispositivos por perto. Se você negar, o relógio ainda acompanha enquanto o Veloq está na tela.

O descanso vem desligado até você ligá-lo. Escolha um padrão em **{{label recording.settings}}**, ou defina para um exercício. Quando um descanso termina você recebe uma notificação com a próxima série, no Android e no iPhone, então pode sair da tela. No Android uma notificação pode chegar atrasada, porque o Veloq não pede alarmes exatos.

Se você esquecer de finalizar, o Veloq pergunta, depois de {{fact recording.forgottenHours}} horas sem nada marcado, se deve finalizar o treino a partir da última vez que você fez algo. Toda mudança é guardada na hora, então fechar o app não perde nada.

## Barras e anilhas

Em **{{label recording.settings}}**, a tela **{{label strength.equipment.title}}** é onde você lista as barras, anilhas e halteres e kettlebells fixos que você tem.

{{walk recording-equipment}}

Com eles listados, a visão de foco mostra quais anilhas vão em cada lado. Ela usa o menor número de anilhas, depois as mais pesadas primeiro. Um peso que ela não consegue montar é informado com o mais próximo abaixo e acima. Num exercício de barra livre, a barra olímpica é oferecida antes da barra W. **{{label strength.equipment.share}}** e **{{label strength.equipment.import}}** levam a configuração entre celulares.

## Gravar com um relógio

Um treino pode ser gravado neste celular e num relógio ao mesmo tempo. A gravação do celular é a sessão que você conduziu aqui, com suas séries, repetições e descanso. A gravação do relógio é o arquivo do próprio relógio, com as leituras que ele fez, e chega ao Veloq por qualquer fonte conectada de onde veio.

Quando as duas rodam ao mesmo tempo por pelo menos metade da mais curta, o Veloq as junta num só treino, como [qual número prevalece](../../sources/advanced/which-figure-wins/) descreve. Quando isso não acontece, pareie você mesmo. Abra o treino neste celular, escolha **{{label strength.pairWithWatch}}** e selecione a gravação desse dia. As séries do celular então substituem as do relógio no treino único, e o arquivo do celular fica guardado ao lado do do relógio.

**{{label strength.unpair}}**, na lista **{{label activity.places.title}}** do treino, devolve os dois como eram: o treino do celular é guardado de novo a partir do próprio arquivo, e as séries do relógio voltam.

Um par feito à mão continua pareado nas sincronizações seguintes, e uma separação continua separada. O Veloq não pareia de novo, por conta própria, uma gravação separada.

O treino do celular é enviado ao intervals.icu como qualquer gravação. Se o intervals.icu já tem a cópia do relógio, nada mais é enviado para o treino do celular. Caso contrário, o treino é enviado sob o treino pareado.

## Finalizar

Finalizar mostra a duração, as séries, o volume total e a frequência cardíaca média, se houver. Dê à sessão um nome e uma nota, e escolha **{{label strength.recorder.saveAsWorkout}}** se quiser partir dela de novo.

As séries de aquecimento ficam fora do arquivo salvo e do resumo. Se você deixar **Resumo de força** ligado nos ajustes de gravação, uma linha por exercício é escrita na descrição da atividade no intervals.icu, seguida das suas próprias notas.

As sessões são enviadas pelas mesmas regras de qualquer gravação. Veja [sua primeira atividade](../your-first-activity/). Para o resto, os números de anilhas e limites, veja [descanso e anilhas](../advanced/rest-and-plates/).
