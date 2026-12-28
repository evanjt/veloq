---
title: Dentro de uma atividade
description: O mapa atrás da folha, as abas dela, os cartões de estatísticas e de onde vem cada número.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Toque em um cartão no feed e a atividade abre.

{{walk tab-feed}}

## O mapa e a folha

O trajeto está no mapa e, por cima dele, há uma folha. A folha descansa em três alturas, **{{label maps.sheetStop.peek}}**, metade e cheia, então você lê os números e ainda vê por onde passou. Arraste a folha entre elas. Uma atividade sem trajeto, como um treino de academia ou um pedal no rolo, é uma página única e simples.

{{walk activity-sheet}}

Em um tablet, ou em uma janela larga o bastante, a folha fica ao lado do mapa em vez de por cima.

Os três pontos no cabeçalho reúnem as ações da atividade. **{{label layout.editTitle}}** abre o editor dos gráficos, dos cartões de estatísticas e das zonas, quando os gráficos já têm blocos para organizar. Veja [personalizar as telas](../making-the-screens-yours/).

## Os botões do mapa

**{{label maps.layers}}** reúne o que o mapa desenha:

- o estilo do mapa, claro, escuro ou satélite;
- terreno em 3D;
- **{{label maps.colorByGradient}}**, quando a atividade tem altitude. Ele colore o trajeto em degraus: plano até 2 por cento, depois de 2 a 5, de 5 a 10 e acima de 10, frio para descida e quente para subida; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- o **mapa de calor**, as **seções** e as **rotas** ao redor desta atividade. Os três começam desligados, e o Veloq lembra da sua escolha separadamente para os mapas de atividade, de seção e de rota.

{{walk activity-layers}}

Ao lado há um botão para o mapa em tela cheia e uma bússola que aparece quando você gira ou inclina o mapa. Toque em uma seção ou na rota combinada no mapa e a aba dela abre, com a folha subindo da altura mais baixa.

O estilo, o 3D ou a câmera com que você sai de uma atividade ficam guardados para essa atividade. Saia do 3D depois de mover a câmera e a imagem do feed é redesenhada a partir dela, com a opção de desfazer.

## As abas

- **{{label activityDetail.tabs.charts}}** está sempre presente. Veja [ler os gráficos](../reading-the-charts/).
- **Exercícios** é a primeira aba de um treino de força.
- **Comprimentos** é para natação em piscina: uma tabela por nado e cada comprimento.
- **{{label activityDetail.tabs.route}}** compara esta atividade com as outras na mesma rota, ou diz que ainda não há correspondência. Abaixo dela, **{{label routeHistory.changesTitle}}** lista cada mudança em uma rota que cita esta atividade, como entrar em uma rota ou a rota de origem se mover, com a correspondência de quando ela entrou. Uma rota que depois se fundiu a outra ainda lista as suas mudanças. Toque em uma para abri-la no histórico dessa rota.
- **{{label activityDetail.tabs.sections}}** tem um cartão para cada seção que a atividade cruza, cada um com um pequeno gráfico dos seus tempos. A linha de cima conta os recordes, mais rápidos e mais lentos, e depois diz quantas seções mudaram, que nenhuma mudou, ou que ainda está conferindo. Toque em um cartão uma vez para marcá-lo no mapa e de novo para abri-lo. Deslize um para o lado para tirá-lo desta atividade, com opção de desfazer. Quando o traçado de uma seção foi refeito ou o recorde dela mudou por perto desta atividade, o cartão diz isso em uma linha embaixo do gráfico. Toque na linha para abrir o histórico daquela seção no ponto da mudança. Abaixo dos cartões, **{{label sectionHistory.changesTitle}}** guarda as mudanças sem cartão acima, como uma seção que já não existe, com o motivo e o recorde. Ele diz onde a atividade estava perto da mudança, nunca que ela a causou.

As abas de rota e de seções aparecem para atividades com GPS, e só com a correspondência de rotas ligada. Veja [rotas e seções](../../routes-and-sections/).

## Por que você recebeu uma notificação

Uma atividade que gerou uma notificação mostra, abaixo dos cartões de estatísticas na aba de gráficos, **{{label activity.notificationClaim.title}}**. Ali estão a notificação como foi enviada e os números em que ela se baseou: seu tempo em uma seção contra o tempo a bater, ou os watts de um degrau de limiar. Se a correspondência de rota ainda não tinha se firmado quando a notificação foi enviada, isso é dito. Uma atividade que não gerou nenhuma não mostra nada.

## O plano que ela seguiu

Uma atividade que o Veloq gravou enquanto seguia um plano mostra **{{label activityDetail.planSteps.title}}** na aba de gráficos, uma linha por passo, na ordem do plano. **{{label activityDetail.planSteps.planned}}** é o tempo ou a distância do passo e a meta como o plano a escreveu. **{{label activityDetail.planSteps.done}}** é quanto o passo durou e a média simples da série na medida da meta: watts, frequência cardíaca ou ritmo. Um passo que a gravação não chegou a fazer mostra **{{label activityDetail.planSteps.notReached}}**. Nada é pontuado, marcado ou colorido.

Só uma gravação que seguiu os seus passos sabe onde cada um estava. Qualquer outra atividade com uma entrada de plano que tenha passos mostra uma segunda lista **{{label activityDetail.planSteps.title}}** só com os passos planejados da entrada, cada um com o seu tempo ou distância, e as voltas ficam na lista delas. Nenhuma linha liga um passo a uma volta, mesmo que as contagens coincidam.

## Cartões de estatísticas

Sob os gráficos ficam cartões de carga de treino, potência, frequência cardíaca, cadência, velocidade ou ritmo, terreno novo, energia e condições. Um cartão aparece quando a atividade tem o número, e um é deixado de fora quando o seu fluxo já é uma faixa no gráfico. Toque em um cartão para ver a folha por trás: o máximo, os números que ficam ao lado dele e, para a frequência cardíaca, a frequência cardíaca de repouso e a variabilidade daquele dia.

Uma corrida ou natação que mexeu na sua velocidade crítica mostra o degrau no cartão de ritmo, no lugar do máximo: **{{label statsScreen.criticalSpeed}}**, o ritmo alcançado e os segundos que ele moveu o ritmo. O degrau de eFTP de uma atividade de ciclismo aparece do mesmo jeito no cartão de potência. Um degrau que deixa o ritmo impresso igual não é mostrado. Uma queda é mostrada como é.

Alguns deles dizem de onde vieram:

- **Precisa do intervals.icu** aparece onde estariam a recuperação da frequência cardíaca, o esforço ou o clima, para uma atividade que o intervals.icu não entregou.
- **Terreno novo** é a fração dos quadrados do mapa que você pisou e que nenhuma atividade anterior tinha. Veja [terreno novo](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** traz a temperatura do clima que o intervals.icu guarda para a atividade, e o cartão cita o intervals.icu. Os detalhes dão a faixa de temperatura e de sensação térmica, a faixa de vento, a rajada mais forte e a direção de onde o vento veio, como {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} e {{label activity.stats.windFrom}}, lidos das séries de clima que o intervals.icu guarda. Uma linha só aparece para uma série guardada. Uma leitura de sensor é do seu aparelho, e o cartão a chama de **{{label activity.stats.deviceSensor}}**.

## Onde está

No fim da primeira aba, os gráficos ou os exercícios de um treino de força, há uma linha: **{{label activity.places.title}}**. Ela mostra **{{label activity.places.thisPhone}}** e cada serviço que guarda a atividade, ou a única coisa que merece uma olhada, como **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Toque nela para ver a história toda.

{{walk activity-places-sheet}}

A lista tem uma linha por lugar, e cada lugar afirma só o que o Veloq viu:

- **{{label activity.places.onThisPhone}}** é a sua biblioteca. Ela diz quando o arquivo original está guardado e quando o próprio Veloq gravou a atividade.
- **intervals.icu** aparece como conferido no dia em que a lista inteira dele citou a atividade pela última vez, como enviado no dia em que o Veloq leu um envio de volta, ou como não está mais lá a partir do dia em que o Veloq notou que ela saiu da lista. Uma cópia em outra conta não diz nada sobre agora.
- **Garmin** é lido no dia em que o Veloq o leu. Uma atividade que o intervals.icu recebeu da Garmin diz que veio da Garmin, o que não é o mesmo que estar na Garmin hoje.
- **{{label activity.places.watch.name}}** é um relógio Garmin no cabo, lido no dia em que o Veloq o leu, ou agora enquanto estiver ligado. Veja [Um relógio Garmin no cabo](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Saúde** e **{{label activity.places.files}}** dizem quando foram lidos.

Sob cada lugar está o que ele forneceu, como o mapa, os gráficos, as voltas ou as séries. Um lugar que não forneceu nada não recebe crédito por nada, então a frequência cardíaca só é citada quando uma fonte foi registrada para ela.

Abaixo dos lugares, **{{label activity.places.changes.title}}** lista o que o Veloq notou mudar, da mais nova para a mais antiga, cada uma com o seu dia e o motivo. Uma medida que mudou mostra o valor antigo e o novo, e diz se o intervals.icu mandou um valor novo, se o Veloq a mediu de novo ou se um arquivo anexado deu um registro mais completo. Uma fonte que a atividade deixou diz por que a atividade ficou. Várias mudanças em uma medida no mesmo dia aparecem como uma linha só. Sem nada registrado, o grupo diz **{{label activity.places.changes.none}}**, o que não afirma que nada nunca mudou.

Pela lista você pode abrir a atividade no intervals.icu, enviar ou tentar de novo o envio de uma gravação feita pelo Veloq, conectar a Garmin ou desparear um treino de força. Qualquer atividade cujo arquivo o Veloq guardou, uma importação inclusive, também pode subir para o intervals.icu, e subir de novo quando o intervals.icu já não a tem. Nada sobe até você tocar.

Se uma parte da atividade não pôde ser lida, um aviso diz qual, o trajeto ou os fluxos.

## Uma atividade que você não consegue abrir

Uma atividade removida abre uma página com o nome, o esporte, o dia e a distância, e o dia em que ela saiu. A página diz o motivo quando sabe: ela saiu do intervals.icu, foi excluída do app de saúde de onde veio, ou você a removeu no Veloq. Não há nova tentativa, porque não sobrou nada para baixar.

Se os detalhes guardados de uma atividade estão danificados e não resta cópia para reconstruí-los, a página diz isso, com o dia em que o Veloq descobriu. O Veloq tenta as cópias primeiro, então você só vê isso depois que elas acabam.
