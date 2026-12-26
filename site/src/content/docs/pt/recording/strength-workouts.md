---
title: Treinos de força
description: Gravar uma sessão de musculação série a série, descansar entre as séries, configurar suas barras e anilhas e levar treinos para dentro e para fora.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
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
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Uma sessão de força é gravada série a série, não como um relógio e um mapa. O Veloq guarda o peso, as repetições e o descanso de cada série, e a frequência cardíaca se houver um sensor pareado.

## Começar

Abra **{{label recording.startActivity}}**, escolha Weight Training e inicie. A tela inicial oferece:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, que salva um treino sem começá-lo. Veja abaixo.
- **{{label recording.startWithPlan}}**, quando seu calendário tem um treino de força para hoje.
- **{{label strength.recorder.logPast}}**, um formulário para uma sessão que você não gravou ao vivo.
- **{{label strength.recorder.import}}**, para um arquivo de treino.
- Uma lista dos seus treinos recentes, para começar de novo. Duas sessões com os mesmos exercícios contam como uma entrada.
- **{{label strength.recorder.savedWorkouts}}** e **{{label strength.recorder.removedWorkouts}}**, que você pode restaurar. Um treino salvo pode ser iniciado e compartilhado pelo celular. Renomear ou excluir um é feito no navegador vinculado, não no celular.

{{gallery strength-start history}}

## Montar um treino

**{{label strength.build.title}}** lista os seus exercícios em ordem. Cada exercício tem as suas séries, e um toque numa série abre as repetições ou o tempo, o peso e o aquecimento num teclado. **{{label strength.recorder.addExercise}}** abre o seletor de exercícios. Dois botões movem um exercício para cima ou para baixo, e **{{label strength.recorder.groupWithNext}}** o une ao seguinte num grupo. O descanso depois de um exercício, ou depois do grupo, tem o seu próprio ajuste. Nada precisa de arrastar.

Toda série que você monta é uma série planejada. Nada está feito até você fazer. Um treino salvo precisa de um nome e aparece em **{{label strength.recorder.savedWorkouts}}**.

A mesma página abre a partir de uma entrada de plano num dia de Musculação: **{{label weekPlan.buildWorkout}}** monta a cópia própria da entrada, e **{{label strength.build.saveForReuse}}** também a guarda como treino salvo. Mudar depois um treino salvo nunca muda uma entrada montada a partir dele. O tempo da entrada fica em branco a menos que você o digite, já que o Veloq não o calcula a partir das séries.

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

No Android, um relógio Garmin com o campo de dados do Veloq acompanha o treino com você. Ele recebe o plano quando o treino começa e depois de cada mudança que você faz no celular, e um toque de volta no relógio marca a série aqui também. Uma pequena marca de relógio no cabeçalho diz se o relógio está conectado, ainda esperando o plano ou sem responder. **{{label strength.watch.undo}}** desfaz o último toque do relógio e leva o relógio de volta junto. Sem relógio, nada muda. Uma série que o relógio envia atrasada ainda conta: ela entra no treino mesmo depois de você parar ou finalizar no celular, e um treino que você descarta aqui fica fora de vista por {{fact recording.watchKeepDays}} dias, caso o relógio ainda tenha algo a dizer. Cada toque encontra a série para a qual foi feito, mesmo que você tenha adicionado ou removido séries aqui nesse meio-tempo. Mude as repetições ou o peso da mesma série nos dois e vale a mudança mais recente.

O cabeçalho mostra o relógio e as séries feitas. Com uma frequência cardíaca chegando, ele também mostra a leitura mais recente ao lado de um traço dos últimos minutos.

{{gallery strength-live-header heart-rate}}

Toque na marca do relógio para abrir **{{label strength.watch.sheet.title}}**. Ela nomeia o relógio, diz há quanto tempo o Veloq ouviu falar dele pela última vez e diz se o plano está no relógio ou ainda a caminho. Quando algo está errado, um botão oferece a correção, como enviar o plano de novo. Uma linha no fim abre a página do relógio Garmin.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pause o treino no relógio e o celular acompanha. A tela dá lugar a **{{label strength.recorder.pausedOnWatch}}**, com quanto do treino já tinha passado quando pausou e as suas séries como estavam. **{{label strength.recorder.resumePaused}}** devolve o treino ao celular. **{{label strength.recorder.finishPaused}}** segue para o resumo, que termina o treino na pausa. Se o relógio depois silenciar, o Veloq oferece terminar o treino na hora em que ele pausou.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Planejou uma sessão de força para hoje, ou para qualquer dia desta semana? Sem treino em andamento, ela encabeça a lista de início do relógio, logo depois do treino vazio, marcada como Hoje ou Qualquer dia. Comece por ali e o treino roda a partir das séries da própria entrada e depois responde à entrada quando você o termina. Descarte o treino e a entrada continua aberta. Uma entrada que é só texto não tem séries, então não é listada. Uma que você respondeu ou apagou depois de a lista sair não começa nada, e o relógio recebe a lista de novo.

Começou o próximo treino no relógio enquanto o último esperava no resumo? Sem problema. O Veloq salva o treino parado com o nome de costume, com cada série que você marcou, e o novo continua. Um treino parado sem nenhuma série marcada é posto de lado em vez de salvo.

Tudo sobre a conexão fica numa página: **{{label remoteLink.title}}**, e depois **{{label garminWatch.title}}** em **{{label remoteLink.groupWatches}}**. O cartão do topo nomeia o relógio, diz em que pé está a conexão (conectado, plano a caminho, plano no relógio, fora de alcance) e oferece o próximo passo quando é preciso, como **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** lista o que o relógio guarda e o que foi enviado mas ainda não confirmado. **{{label garminWatch.syncNow}}** envia as seções que faltam ao relógio e pergunta o que ele guarda. **{{label garminWatch.helpTitle}}** recolhe os passos de configuração, o estado da instalação na tela de treino, um botão de teste e a atividade recente da conexão.

A tela do Veloq é adicionada no relógio, uma vez para cada esporte. Os passos estão em [O relógio Garmin](../garmin-watch/).

Para continuar ouvindo o relógio com o celular bloqueado, o Android precisa que o Veloq tenha acesso a dispositivos por perto. Se você negar, o relógio ainda acompanha enquanto o Veloq está na tela.

O descanso vem desligado até você ligá-lo. Escolha um padrão em **{{label recording.settings}}**, ou defina para um exercício. Quando um descanso termina você recebe uma notificação com a próxima série, no Android e no iPhone, então pode sair da tela. No Android uma notificação pode chegar atrasada, porque o Veloq não pede alarmes exatos.

Esqueceu de salvar? O Veloq cuida disso. Um treino que você parou se salva sozinho {{fact recording.forgottenHours}} horas depois, ou assim que a cópia dele no seu relógio chega. Um deixado rodando sem nada marcado por {{fact recording.forgottenHours}} horas é parado na última coisa que você fez e se salva sozinho {{fact recording.assumedSaveHours}} horas depois disso. Nada se salva sozinho enquanto o resumo está na tela, um nome que você digitou ali é o que ele recebe, a entrada de plano que você escolheu ali é a que ele responde, e com o app fechado tudo acontece na próxima vez que você o abre. Toda mudança é guardada na hora, então fechar o app não perde nada.

## Barras e anilhas

Em **{{label recording.settings}}**, a tela **{{label strength.equipment.title}}** é onde você lista as barras, anilhas e halteres e kettlebells fixos que você tem.

{{walk recording-equipment}}

Com eles listados, a visão de foco mostra quais anilhas vão em cada lado. Ela usa o menor número de anilhas, depois as mais pesadas primeiro. Um peso que ela não consegue montar é informado com o mais próximo abaixo e acima. Num exercício de barra livre, a barra olímpica é oferecida antes da barra W. **{{label strength.equipment.share}}** e **{{label strength.equipment.import}}** levam a configuração entre celulares.

## Gravar com um relógio

Um treino pode ser gravado neste celular e num relógio ao mesmo tempo. A gravação do celular é a sessão que você conduziu aqui, com suas séries, repetições e descanso. A gravação do relógio é o arquivo do próprio relógio, com as leituras que ele fez, e chega ao Veloq por qualquer fonte conectada de onde veio.

Quando as duas rodam ao mesmo tempo por pelo menos metade da mais curta, o Veloq as junta num só treino, como [qual número prevalece](../../sources/advanced/which-figure-wins/) descreve. Quando isso não acontece, pareie você mesmo. Abra o treino neste celular, escolha **{{label strength.pairWithWatch}}** e selecione a gravação desse dia. As séries do celular então substituem as do relógio no treino único, e o arquivo do celular fica guardado ao lado do do relógio.

**{{label strength.unpair}}**, na lista **{{label activity.places.title}}** do treino, devolve os dois como eram: o treino do celular é guardado de novo a partir do próprio arquivo, e as séries do relógio voltam.

Um par feito à mão continua pareado nas sincronizações seguintes, e uma separação continua separada. O Veloq não pareia de novo, por conta própria, uma gravação separada.

Um treino de força que o teu relógio acompanhou espera que a cópia do relógio chegue pelo intervals.icu antes de o ficheiro do telemóvel ser enviado. Se a cópia chegar, nada mais é enviado para o treino do telemóvel. Se passar um dia sem ela, o Veloq olha uma vez para esse dia no intervals.icu. Um treino da mesma sessão que já lá esteja fica guardado e nada é enviado. Caso contrário, o treino do telemóvel é enviado sob o treino pareado, e cada um dos seguintes também, até chegar outra cópia do relógio. Enquanto espera, a lista **{{label activity.places.title}}** do treino diz «À espera da cópia do teu relógio». **Enviar agora** salta a espera. Um treino que nenhum relógio acompanhou é enviado logo.

Um relógio pode guardar uma série que o seu celular nunca ouviu, como uma feita depois do último toque. Quando o arquivo dele tem séries terminadas depois de todas as que o celular tem, a página do treino pergunta uma vez: **{{label strength.watchQuestion.keep}}** ou **{{label strength.watchQuestion.add}}**. Adicionar põe cada série com a sua hora e as repetições em branco, para você preencher. A sua resposta é guardada para esse arquivo, então o Veloq não pergunta de novo, nem depois de desparear e parear.

## Finalizar

Finalizar mostra a duração, as séries, o volume total e a frequência cardíaca média, se houver. Dê um nome à sessão.

Não está pronto para voltar ao treino parado? **{{label strength.recorder.startAnother}}** no resumo leva à tela de início, e começar dali salva primeiro o parado. Quando outro treino está rodando, voltar ao antigo é recusado, com uma linha dizendo por quê.

Um treino que terminou sem nenhuma série marcada não é salvo. Por um dia ele espera na tela de início como uma linha com a hora em que começou, onde **{{label strength.recorder.untickedLog}}** abre o formulário com a duração preenchida e **{{label strength.recorder.untickedDiscard}}** o remove. Depois disso ele some. Um com frequência cardíaca ou um aquecimento marcado fica nas suas gravações e nunca é removido sem você pedir.

As séries de aquecimento ficam fora do arquivo salvo e do resumo. Se você deixar **Resumo de força** ligado nos ajustes de gravação, uma linha por exercício é escrita na descrição da atividade no intervals.icu, seguida das suas próprias notas.

As sessões são enviadas pelas mesmas regras de qualquer gravação. Veja [sua primeira atividade](../your-first-activity/). Para o resto, os números de anilhas e limites, veja [descanso e anilhas](../advanced/rest-and-plates/).
