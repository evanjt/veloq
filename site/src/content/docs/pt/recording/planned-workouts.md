---
title: Treinos planejados e rotas
description: Começar um treino pelo seu calendário do intervals.icu, como as etapas funcionam e seguir uma rota salva enquanto você grava.
sidebar:
  order: 4
translatedFrom: 0adf1851200b61a0170fb3ca6f90107f082f2a44
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the lines of your own week plan for today and the ones on no day, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/app/sheets/plan-line.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Se você planeja seu treino no intervals.icu, o Veloq pode iniciar o plano para você. Uma biblioteca sem calendário (só arquivos, Garmin ou saúde) não tem treinos planejados para oferecer.

## Começar por um plano

Abra **{{label recording.startActivity}}**. Os treinos planejados de hoje aparecem ali. Toque em **{{label recording.startWithPlan}}** ao lado de um e o plano é anexado. A gravação começa no esporte do próprio treino, a menos que você tenha escolhido outro esporte da mesma família nessa tela, ciclismo ou corrida. Então **{{label activityTypes.VirtualRide}}** sobre um pedal planejado mantém o plano em ambiente fechado, e **{{label activityTypes.Treadmill}}** sobre uma corrida planejada faz o mesmo. Qualquer outra escolha, ou nenhuma, deixa o esporte do treino como está, e um esporte que é só o padrão nunca muda um plano.

{{walk feed-record}}

O Veloq copia o plano quando você começa. Se você alterar o treino no intervals.icu no meio, a gravação fica com a cópia com que começou. A atividade concluída é associada ao evento do calendário quando é enviada.

## Começar por uma linha do seu plano semanal

As linhas do seu próprio plano semanal para hoje, e as que não têm dia, aparecem abaixo dos treinos do calendário com o mesmo **{{label recording.startWithPlan}}**. Um treino de força salvo ou uma sessão copiada começa pelas suas séries, e qualquer outra linha inicia uma gravação simples do esporte dela, ou do esporte que você escolheu da mesma família, como acima. Ao salvar, a atividade fica ligada à linha, e uma linha da qual você já gravou não é oferecida de novo. Descartar a gravação deixa a linha como estava. A linha nunca é enviada ao intervals.icu: só um treino do calendário é associado ao envio.

### Etapas numa linha

Quando as palavras de uma linha se leem como etapas para o esporte dela, como `4x8min hard, 2min easy`, a folha lista as etapas com seus tempos e distâncias abaixo do texto, ao lado de **Seguir estas etapas**. A chave vem desligada numa linha nova. Ligada, uma gravação iniciada pela linha executa essas etapas como as de um treino do calendário. Uma linha cujas palavras não se leem como etapas, um treino de força salvo e um esporte sem leitura continuam como texto, e não mostram a lista nem a chave. Mudar as palavras de modo que se leiam diferente desliga a chave.

Uma meta nas palavras vira a meta da etapa. Assim `4x8min @ 95-100%, 2min easy` num pedal segue quatro etapas de 8 minutos a 95 a 100 % do FTP, e a gravação mostra a barra das etapas. O Veloq lê `% FTP`, watts, uma zona de potência, `% LTHR`, `% FC máx.`, bpm, uma zona de frequência cardíaca e um ritmo como `4:30/km`. Uma porcentagem ou zona sem medida nomeada é potência, e só num pedal. Uma porcentagem é convertida em watts ou bpm pelo limiar salvo para o esporte. Sem nenhum salvo, a porcentagem fica sozinha. Palavras que nomeiam duas metas, ou uma que o Veloq não consegue situar, ficam como palavras.

## Como as etapas funcionam

- Uma etapa por tempo conta regressivamente no relógio em movimento, então uma pausa não consome o tempo dela.
- Uma etapa por distância termina quando você a percorre.
- Uma etapa sem nenhum dos dois espera até você tocar em **Próxima etapa**.
- Uma meta aparece como o plano a escreveu e, para potência e frequência cardíaca, o valor real a partir do seu limiar fica ao lado, como `75% FTP (180 W)`. Uma meta de ritmo fica como foi escrita.

A mudança de etapa aparece na tela de gravação. Ela não é falada, não vibra nem aparece na tela de bloqueio, e não fecha uma volta.

## Uma sessão de força planejada

Um treino de força planejado é lido linha por linha. Uma linha como `Squat 3x10 40 kg rest 90s` vira um exercício com três séries de dez, quarenta quilos e noventa segundos de descanso. Um intervalo como `3x8-12` planeja o número menor. Uma linha que o Veloq não consegue ler é guardada como nota, então nada se perde. [Treinos de força](../strength-workouts/) explica como a sessão é gravada.

## Seguir uma rota salva

Na tela de gravação, toque numa linha de rota no mapa ou escolha **{{label recording.routeOverlay.title}}**. O Veloq oferece suas próprias rotas salvas para esse esporte que começam perto de você e, depois, **{{label recording.routeOverlay.allRoutes}}**. Nada é seguido até você escolher uma, e uma seção não pode ser seguida.

Enquanto você segue, a tela mostra a distância restante. A próxima curva aparece com antecedência, e sair da rota é indicado na hora, com uma vibração no Android. As indicações de curva ficam na tela. [Seguir uma rota](../../routes-and-sections/following-a-route/) traz as regras para estar na rota, sair dela e voltar.
