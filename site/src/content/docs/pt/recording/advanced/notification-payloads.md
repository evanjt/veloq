---
title: Notificações e o que elas enviam
description: Quais notificações o Veloq pode postar, quais bibliotecas podem recebê-las, como a frase de uma notificação é escolhida e o que sai do celular para fazer uma.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Uma notificação do Veloq é montada no celular, a partir da sua própria biblioteca, e o servidor que a entrega nunca vê o que ela diz. Esta página lista os tipos, quem pode recebê-las, como uma frase é escolhida e o que viaja.

## Os tipos

| Tipo                             | Quando                            | Precisa da chave do Veloq   | Servidor envolvido                             |
| -------------------------------- | --------------------------------- | --------------------------- | ---------------------------------------------- |
| Atividade nova                   | Uma atividade chega               | Sim                         | Com OAuth do intervals.icu, sim. Com Garmin, não |
| Gravação em andamento            | Você está gravando                | Só a permissão do celular   | Não                                            |
| Gravação interrompida            | O Android fechou o app no meio do treino | Só a permissão do celular | Não                                       |
| Descanso acabou                  | Um descanso termina num treino de força | Só a permissão do celular | Não                                      |
| Um navegador vinculado pede para conectar | Um navegador pareado acorda o celular | O próprio fluxo | Sim, com um id opaco                        |

## Quais bibliotecas podem ter notificações de atividade

- **intervals.icu por OAuth.** O servidor avisa o celular, então ele pode ser avisado com o Veloq fechado.
- **Conexão com a Garmin.** Só local: nenhum token sai do celular. O celular anuncia uma atividade quando ele mesmo a busca, o que faz com o app aberto. Ele não consulta com o app fechado. Uma atividade só conta se começou nas últimas {{fact recording.pulledRideHours}} horas, porque a primeira busca alcança meses atrás e essas atividades são histórico, não novidade.
- **intervals.icu por chave de API pessoal.** Nenhuma. O app diz: "{{label notifications.settings.requiresOAuth}}"
- **Só arquivos.** Nenhuma. "{{label notifications.settings.requiresRideSource}}"
- **Apple Health, Health Connect.** Nenhuma por conta própria. Ao lado de uma fonte que pode notificar, um treino de saúde das últimas {{fact recording.pulledRideHours}} horas também é anunciado, quando uma abertura ou um retorno ao app o lê.
- **Demo.** Nenhuma.

## Como ligar

Abra **{{label navigation.settings}}**, depois **{{label notifications.settings.title}}** e escolha **{{label notifications.settings.enable}}**. Com uma fonte que envia push, o aviso de privacidade vem primeiro e você o aceita com **{{label notifications.privacy.accept}}**, e então o celular pede a própria permissão. Outras cinco chaves, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** e **{{label notifications.settings.strengthSession}}**, vêm ligadas por padrão.

## Como a frase é escolhida

O Veloq desce por esta lista para a atividade e usa a primeira linha que valer. Uma palavra entre chaves duplas representa um nome ou um tempo que o Veloq preenche.

1. Um recorde numa rota com nome: "{{label notifications.activityBody.routePr}}", com quanto mais rápido quando isso é conhecido.
2. Um recorde numa seção: "{{label notifications.activityBody.sectionPr}}".
3. Recordes em várias seções: "{{label notifications.activityBody.sectionPrMany}}".
4. Um recorde numa rota sem nome: "{{label notifications.activityBody.routePrUnnamed}}".
5. Um marco de condicionamento.
6. Mais rápido que o usual numa rota com nome: "{{label notifications.activityBody.fasterOnRoute}}".
7. Mais rápido que o usual em algumas das suas seções: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Mais lento que o usual numa rota com nome, depois numa seção com nome: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. Uma seção que a atividade encontrou: "{{label notifications.activityBody.newSection}}".
10. Caso contrário, o simples "{{label notifications.activityRecorded.title}}" sobre o nome da atividade.

As linhas 1 a 4 precisam de **{{label notifications.settings.sectionPr}}** ligada, a linha 6 e a contagem de mais rápidas na linha 7 precisam de **{{label notifications.settings.fasterThanUsual}}** ligada, a linha 8 e a contagem de mais lentas na linha 7 precisam de **{{label notifications.settings.slowerThanUsual}}** ligada, e a linha 9 precisa de **{{label notifications.settings.newSection}}** ligada, e uma linha cuja chave está desligada é pulada para a próxima. A linha de músculos de uma sessão de força precisa de **{{label notifications.settings.strengthSession}}** ligada. O usual numa rota ou seção é a mediana dos três esforços imediatamente anteriores à atividade no mesmo sentido, sem contar nenhum com mais de {{fact routes.trendReachDays}} dias de diferença para a atividade, e o tempo da própria atividade é comparado com ele. Com menos de três esforços assim não há usual, e não há linha sobre ele: uma variação dentro de {{fact recording.notificationUsualDeadbandPercent}} % do usual, ou de menos de um segundo, não afirma nada. A linha 7 precisa de pelo menos uma seção mais rápida entre duas ou mais, então "0 de 7" nunca é escrito. Quando há espaço, a mesma contagem acompanha qualquer outra linha, como em "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". Uma seção conta como encontrada pela atividade quando o motor a recortou até {{fact recording.newSectionMinutes}} minutos depois da chegada da atividade, e toda outra atividade sobre ela tinha chegado pelo menos esse tempo antes. Os títulos são **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** e **{{label notifications.activityRecorded.title}}**. O corpo é cortado em {{fact recording.notificationBodyMax}} caracteres, que é mais ou menos o que a tela de bloqueio do Android mostra antes de recolher a linha, e o nome de uma rota ou seção dentro dele em {{fact recording.notificationPlaceMax}}, ou menos quando o corpo passaria do limite. Com a correspondência de rotas desligada, não há linhas de rota nem de seção.

Uma sessão de força diz **{{label notifications.activityBody.strengthMuscles}}** seja qual for a posição das duas chaves.

### Marcos

- **FTP** conta quando subiu pelo menos {{fact recording.notificationFtpWatts}} W (o padrão, que pode ser mudado) nos últimos trinta dias. Ele é dito uma vez, na primeira atividade do dia em que a subida passa a valer, então a segunda atividade do dia não o repete.
- **Ritmo de corrida e de natação** contam no dia cuja leitura melhorou a tendência, além da faixa morta da tabela de tendência. De novo, só a primeira corrida ou natação do dia pode carregá-lo.

### Um alerta por atividade

Cada atividade alerta uma vez. No Android, se o Veloq encontra algo novo, como um recorde achado depois que a entrada simples foi postada, ele altera a entrada enquanto ela ainda está na bandeja, sem som. Uma entrada idêntica nunca é postada duas vezes, então uma entrada dispensada não volta. No iPhone, o que uma entrada dispensada faz quando surge algo novo ainda não foi verificado, então esta página não promete nada sobre isso.

## O que sai do celular

{{diagram alert-is-posted}}

Para uma biblioteca com push, o celular entrega ao servidor um **token de push, sua plataforma, o id do atleta e uma chave de push**, uma chave aleatória que o celular cria uma vez e guarda no próprio armazenamento seguro. O servidor as guarda por {{fact recording.deviceTokenDays}} dias, renova uma vez passada metade desse tempo quando o app abre e mantém no máximo {{fact recording.devicesPerAthlete}} dispositivos por atleta.

Quando o intervals.icu avisa o servidor de uma atividade, o servidor envia ao celular o nome do evento, o id do atleta e o id da atividade, selados com a chave de push do celular junto com a hora do envio, e no iPhone com o título e o corpo da linha simples. A mensagem passa pelo Expo, depois pela Apple ou pelo Google, que veem que uma mensagem foi enviada, a hora e o tamanho, mas não para quem é nem de qual atividade. O servidor tem a chave, então os ids ficam escondidos das empresas que entregam a mensagem, mas não do servidor. Um celular com uma versão que não enviou chave recebe os campos sem selo. O servidor lembra por alguns minutos de um evento que já tratou, então uma repetição não é enviada duas vezes. **A frase nunca está no servidor.**

O celular abre os campos selados sozinho. Uma mensagem que não abre com a sua chave não é tratada: o Android não posta nada para ela, e o iPhone mostra a linha simples do servidor, sem nada buscado e sem atividade para abrir. Depois que o celular abriu um push selado, um push que chega com os ids sem selo recebe o mesmo tratamento, já que qualquer pessoa com o token de push e o id do atleta poderia enviar um. Isso vale até o celular se registrar de novo no servidor, então um servidor que perdeu a chave não deixa o celular mudo.

- **iPhone.** O servidor envia um "Activity Recorded" simples, e uma extensão de notificação no celular abre os campos selados e o reescreve na frase, o que funciona até depois de você forçar o fechamento do app. Se a reescrita falha, a linha simples fica. Um celular reiniciado e ainda não desbloqueado não consegue ler a chave de push, então mostra a linha simples. Num celular sem login no Veloq, a linha simples é postada sem a atividade que ela cita, então um toque abre o app e não uma atividade que a biblioteca não tem.
- **Android.** Um push silencioso acorda um worker, que monta o texto. Um registro feito por uma versão antiga, sem credencial, recebe um push visível. Depois de uma parada forçada, o Android não entrega nada até o app ser aberto de novo.
- **Eventos de fitness, bem-estar, conquistas e ajustes** sincronizam em silêncio e não mostram nada.
- **Desligar as notificações** remove o token. Se o servidor não puder ser alcançado, o app avisa, e o registro expira em {{fact recording.deviceTokenDays}} dias de qualquer forma.

O celular também pede um token de push ao Expo. O Veloq ainda não verificou o lado do iPhone de ponta a ponta, e um iPhone pode mostrar duas entradas para um mesmo envio.
