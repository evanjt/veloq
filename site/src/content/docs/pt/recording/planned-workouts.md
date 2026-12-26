---
title: Treinos planejados e rotas
description: Começar um treino pelo seu calendário do intervals.icu, como as etapas funcionam e seguir uma rota salva enquanto você grava.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Se você planeja seu treino no intervals.icu, o Veloq pode iniciar o plano para você. Uma biblioteca sem calendário (só arquivos, Garmin ou saúde) não tem treinos planejados para oferecer, mas o seu próprio plano funciona do mesmo jeito. Como escrevê-lo está em [planejando o seu treino](../../fitness/planning/).

## Começar por um plano

Abra **{{label recording.startActivity}}**. Os treinos planejados de hoje aparecem ali. Toque em **{{label recording.startWithPlan}}** ao lado de um e o plano é anexado. A gravação começa no esporte do próprio treino, a menos que você tenha escolhido outro esporte da mesma família nessa tela, ciclismo ou corrida. Então **{{label activityTypes.VirtualRide}}** sobre um pedal planejado mantém o plano em ambiente fechado, e **{{label activityTypes.Treadmill}}** sobre uma corrida planejada faz o mesmo. Qualquer outra escolha, ou nenhuma, deixa o esporte do treino como está, e um esporte que é só o padrão nunca muda um plano.

{{walk feed-record}}

O Veloq copia o plano quando você começa. Se você alterar o treino no intervals.icu no meio, a gravação fica com a cópia com que começou. A atividade concluída é associada ao evento do calendário quando é enviada.

## Começar por uma linha do seu plano semanal

Uma linha nova de corrida, pedal ou natação pode receber passos de **{{label weekPlan.buildSteps}}** antes de ser salva. Se você mudar os passos de um treino salvo, o Veloq lista as entradas futuras que têm uma cópia dele, cada uma com um interruptor. Ative as que devem receber a mudança e toque em aplicar. Um único Desfazer volta tudo como estava. Cópias que você editou depois e dias que já passaram não aparecem na lista.

As sessões e corridas do seu próprio plano semanal para hoje, e as que não têm dia, aparecem abaixo dos treinos do calendário com o mesmo **{{label recording.startWithPlan}}**. Uma nota, um tempo livre ou uma meta é algo para ler, não para começar, então nunca aparece. Uma linha com um treino de força começa pela própria cópia dele, feita quando você pôs o treino na linha, então mudar ou apagar depois o treino salvo nunca toca numa linha já planejada. Uma sessão copiada começa pelas suas séries, e qualquer outra linha inicia uma gravação simples do esporte dela, ou do esporte que você escolheu da mesma família, como acima. Ao salvar, a atividade fica ligada à linha, e uma linha da qual você já gravou não é oferecida de novo. Descartar a gravação deixa a linha como estava. A linha fica no Veloq, a menos que você ligue **{{label planExchange.switch}}** na página **{{label planReminder.pageTitle}}**. Com a chave ligada, a linha é enviada com o dia, o esporte, as palavras, o tempo, a distância, as etapas e a nota, e o pareamento também pode ir. Com ela desligada, só o número de um treino do calendário vai com o envio, como antes. Veja [trocar planos](../../sources/exchanging-plans/).

## Escolher a entrada a que uma gravação responde

A revisão de uma gravação tem uma linha **{{label recording.plan.row}}** quando a gravação veio de uma entrada, ou esta semana tem uma aberta. Ela mostra a entrada, ou **{{label recording.plan.choose}}**. Toque nela para escolher outra entrada aberta da semana, própria ou do calendário, ou **{{label recording.plan.none}}**. Ela nunca pergunta e nunca impede Salvar. A escolha é guardada no Veloq na hora, sem rede, então a entrada aparece como feita de imediato. O número do treino do calendário vai ao intervals.icu com o envio só quando a entrada respondida é o treino com que você começou. Qualquer outra escolha, ou nenhuma, não envia número. Nenhuma depois de começar por uma entrada deixa a atividade fora de qualquer plano, então o pareamento do próprio calendário não a traz de volta.

### Etapas numa linha

Quando as palavras de uma linha se leem como etapas para o esporte dela, como `4x8min hard, 2min easy`, a folha lista as etapas com seus tempos e distâncias abaixo do texto, ao lado de **Seguir estas etapas**. A chave vem desligada numa linha nova. Ligada, uma gravação iniciada pela linha executa essas etapas como as de um treino do calendário. Uma linha cujas palavras não se leem como etapas, um treino de força salvo e um esporte sem leitura continuam como texto, e não mostram a lista nem a chave. Mudar as palavras de modo que se leiam diferente desliga a chave.

Uma meta nas palavras vira a meta da etapa. Assim `4x8min @ 95-100%, 2min easy` num treino de ciclismo segue quatro etapas de 8 minutos a 95 a 100 % do FTP, e a gravação mostra a barra das etapas. O Veloq lê `% FTP`, watts, uma zona de potência, `% LTHR`, `% FC máx.`, bpm, uma zona de frequência cardíaca e um ritmo como `4:30/km`. Uma porcentagem ou zona sem medida nomeada é potência, e só num treino de ciclismo. Uma porcentagem é convertida em watts ou bpm pelo limiar salvo para o esporte. Sem nenhum salvo, a porcentagem fica sozinha. Palavras que nomeiam duas metas, ou uma que o Veloq não consegue situar, ficam como palavras. <!-- figure: an example of a line's words, not a stored figure -->

## Dar uma atividade a uma entrada depois

Abra o dia da entrada pela tela Plano. Uma sessão ou corrida de hoje ou de um dia anterior sem atividade mostra **{{label weekPlan.chooseActivity}}**. Toque e escolha na lista. As atividades do próprio dia da entrada vêm primeiro, depois os dias mais próximos, e as setas avançam a lista uma semana. Nada é escolhido por você. Um toque numa linha dá a atividade à entrada e fecha a lista.

Uma atividade que já está em outra entrada diz isso na sua linha, e pegá-la a move: o aviso nomeia a entrada de onde ela veio. Quando uma entrada tem uma atividade, o menu dela oferece **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** e **{{label weekPlan.removeActivity}}**, cada um uma mudança com um Desfazer. Remover uma atividade que o intervals.icu pareou a deixa fora de qualquer plano, então a próxima sincronização não a traz de volta. Um par feito pelo intervals.icu diz **{{label weekPlan.pairedOnSource}}**. Funciona do mesmo modo nas suas próprias entradas e nos treinos e corridas recebidos do calendário, e nada é enviado ao intervals.icu. Uma atividade de outro dia fica no seu próprio dia. Só a entrada a mostra como feita.

## Escolher a entrada a partir da atividade

Uma atividade que responde a uma entrada de plano mostra uma linha **{{label weekPlan.planRow}}** sob os seus rótulos, com o nome e o dia da entrada. Toque nela para abrir esse dia. Sem entrada, a página não desenha nada e não sugere nada.

O menu da atividade tem **{{label weekPlan.addToPlan}}**, ou **{{label weekPlan.changePlanEntry}}** quando ela tem uma entrada. A lista mostra as entradas da semana com o dia da própria atividade primeiro, e as setas avançam a semana. Uma entrada que já tem uma atividade diz isso, e esta é adicionada ao lado dela. No fim, **{{label weekPlan.newFromActivity}}** toma o dia, o esporte e o nome da atividade e deixa em branco o tempo e a distância planejados. **{{label weekPlan.notInPlan}}** só aparece quando a atividade tem uma entrada. Cada escolha é uma mudança com um Desfazer.

## Como as etapas funcionam

- Uma etapa por tempo conta regressivamente no relógio em movimento, então uma pausa não consome o tempo dela.
- Uma etapa por distância termina quando você a percorre.
- Uma etapa sem nenhum dos dois espera até você tocar em **{{label recording.workoutNext}}**. O guia diz **{{label recording.workoutPressNext}}** ao lado da etapa e não mostra contagem regressiva.
- Uma rampa mostra a meta que você alcançou, então no meio de uma rampa de 100 a 200 W o guia mostra 150 W.
- Uma meta aparece como o plano a escreveu e, para potência e frequência cardíaca, o valor real a partir do seu limiar fica ao lado, como `75% FTP (180 W)`. Uma meta de ritmo fica como foi escrita.

Ao salvar, o Veloq guarda com a atividade quando cada etapa começou e terminou, e a aba de gráficos as mostra em **{{label activityDetail.planSteps.title}}**. Veja [dentro de uma atividade](../../activities-and-the-map/inside-an-activity/). Um corte na revisão move as etapas com ele, como move as voltas, e uma etapa cortada por inteiro some. Uma etapa que você não chegou a fazer fica na lista como **{{label activityDetail.planSteps.notReached}}**. Um plano muito longo guarda as etapas sem as palavras, e um longo demais mesmo assim não guarda nenhuma. A atividade é salva de qualquer forma.

A mudança de etapa aparece na tela de gravação. A tela de bloqueio mostra a etapa atual, a meta e o tempo ou a distância restante, como `Etapa 3 de 8 · 250–270 W · faltam 2:40`: no Android na notificação, no iPhone na Live Activity. Uma etapa definida nem por tempo nem por distância diz que espera por você. Uma mudança de etapa não é falada. Cada etapa que termina fecha uma volta no seu próprio limite, então as voltas seguem o plano. O celular vibra uma vez a cada mudança só quando você liga Vibrar a cada etapa na página Plano de treino, que vem desligada até então.

## Compartilhar as etapas como arquivo de treino

Abra uma linha salva do seu plano semanal que se leia como etapas, e **{{label weekPlan.shareFit}}** as envia como um arquivo de treino FIT, que um app ou dispositivo que leia arquivos de treino pode abrir. Porcentagens de um limiar viram watts ou batimentos por minuto a partir dos seus limiares salvos. Uma meta que o arquivo não comporta fica de fora, e a folha diz qual etapa perdeu o quê acima do botão: uma rampa fica como a sua faixa, uma faixa de zonas como a primeira zona, uma porcentagem sem limiar salvo é descartada e as notas além do campo são cortadas. Edite a linha e salve antes de compartilhar, já que o arquivo é feito a partir da linha salva.

## Uma sessão de força planejada

Um treino de força planejado é lido linha por linha. Uma linha como `Squat 3x10 40 kg rest 90s` vira um exercício com três séries de dez, quarenta quilos e noventa segundos de descanso. Um intervalo como `3x8-12` planeja o número menor. Uma linha que o Veloq não consegue ler é guardada como nota, então nada se perde. [Treinos de força](../strength-workouts/) explica como a sessão é gravada.

A revisão de uma sessão de força tem a mesma linha **{{label recording.plan.row}}**, sob o nome dela. A escolha é guardada com a sessão, então uma sessão que se salva sozinha, depois de um novo início ou de uma longa espera, responde à entrada que você escolheu ali.

## Seguir uma rota salva

Na tela de gravação, toque numa linha de rota no mapa ou escolha **{{label recording.routeOverlay.title}}**. O Veloq oferece suas próprias rotas salvas para esse esporte que começam perto de você e, depois, **{{label recording.routeOverlay.allRoutes}}**. Nada é seguido até você escolher uma, e uma seção não pode ser seguida.

Enquanto você segue, a tela mostra a distância restante. A próxima curva aparece com antecedência, e sair da rota é indicado na hora, com uma vibração no Android. As indicações de curva ficam na tela. [Seguir uma rota](../../routes-and-sections/following-a-route/) traz as regras para estar na rota, sair dela e voltar.
