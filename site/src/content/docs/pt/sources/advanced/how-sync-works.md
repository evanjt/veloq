---
title: Como a sincronização funciona
description: O que cada fonte busca, até onde volta, com que frequência pergunta de novo e o que a interrompe.
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Cada fonte traz seus dados do próprio jeito. Nenhuma precisa de um servidor do Veloq: o celular pergunta à fonte e guarda a resposta.

## intervals.icu

Uma sincronização roda no celular e informa o andamento por um status que o app lê. Ela tem etapas, e cada uma é independente: se uma requisição falha, as outras ainda guardam o que receberam. Uma recusa do seu login encerra a execução, já que nenhuma etapa seguinte teria sucesso.

A etapa de atividades busca os últimos {{fact sync.activityDays}} dias por padrão, e pedir um período mais antigo amplia a janela. Os dados de bem-estar chegam em requisições de {{fact sync.wellnessDays}} dias e voltam até a sua atividade guardada mais antiga.

A etapa do calendário lê {{fact sync.calendarDaysBack}} dias para trás e {{fact sync.calendarDaysOn}} dias para a frente por inteiro a cada sincronização, então um pareamento ou uma edição feita no intervals.icu chega ao celular. Uma vez por dia, ou quando você atualiza o calendário, um índice mais leve do calendário inteiro acha eventos fora dessa janela. Um evento que sumiu é mantido e deixa de ser desenhado adiante. Com **{{label planExchange.switch}}** ligada, uma passada então envia o que é devido e lê de volta o que mudou. Veja [trocar planos](../../exchanging-plans/).

As cinco atividades mais novas ficam prontas primeiro, com o detalhe, o trajeto e os intervalos, para você abrir qualquer uma delas sem rede assim que a primeira tela aparece.

### Quando uma sincronização espera

- Sem rede, nada é enviado. A volta da conexão é o que pergunta de novo.
- Depois de uma recusa do serviço, a sincronização espera o fim do tempo de espera.
- Quando uma sincronização gastou a própria cota de requisições, reiniciar o app não a adianta, porque ela pararia no mesmo ponto. Puxar para atualizar inicia a sincronização.
- Um conteúdo que o serviço diz não existir, com um 404 ou 410, é pedido uma vez cada vez que o app abre, e não a cada sincronização.

## Garmin

Uma chave Garmin traz atividades para o celular em passadas. Cada passada pede as atividades desde o último dia listado e olha {{fact garmin.overlapDays}} dias mais para trás, porque uma atividade pode ser enviada dias depois de feita. Uma atividade que o celular já tem não é baixada de novo.

A primeira passada lista {{fact garmin.firstWindowDays}} dias. Depois dela, um preenchimento retroativo volta um mês de cada vez até a sua atividade mais antiga. Ele guarda o mês que terminou, então, se o app for interrompido, a passada seguinte começa no mês seguinte, e um mês que ficou pela metade é listado de novo, pulando as atividades já guardadas.

Uma atividade digitada no app da Garmin não tem arquivo para baixar, então ela é guardada a partir da entrada que a Garmin lista para ela: nome, esporte, início, duração e distância. Cada passada também lê o nome e o esporte que a Garmin lista para as atividades que você já tem dela e acompanha uma troca de nome ou de esporte feita lá, exceto um nome ou esporte que você editou no Veloq. Uma atividade apagada na Garmin continua na biblioteca, já que uma passada nunca remove uma atividade só porque ela sumiu de uma lista, e uma mudança feita em uma atividade mais antiga que os dias que uma passada lista não é acompanhada.

Uma passada para quando cinco downloads seguidos falham, porque a Garmin está respondendo com erros. Uma atividade cujo original nunca baixa ou nunca decodifica é tentada de novo nas passadas seguintes e abandonada depois de {{fact garmin.skipsToGiveUp}}. Quando a Garmin recusa uma requisição, a passada espera o fim do bloqueio e continua.

Com **{{label experimental.garminBackgroundCheck.title}}** ligada, notificações ligadas e uma chave Garmin guardada, um despertar em segundo plano roda uma verificação mais leve em vez de uma passada. Ela lista só os últimos dias locais da Garmin, baixa o original de cada atividade que a biblioteca não tem e que ainda é novidade, guarda e avisa. Não faz preenchimento retroativo, não pede bem-estar e não mexe na marca d'água, no cursor do preenchimento nem na contagem de passadas com falha de uma atividade, então a próxima passada completa encontra as mesmas atividades guardadas e segue de onde parou. Uma verificação que encontra o bloqueio da Garmin não envia nada.

Os dados de bem-estar vêm da Garmin, qualquer que seja a outra fonte que abastece a biblioteca. Cada passada pede de novo os últimos {{fact garmin.wellnessTrailingDays}} dias, porque a Garmin preenche o HRV e o sono de uma noite na manhã seguinte. Cada passada também vai um ano mais para trás, até dois anos seguidos virem vazios ou até chegar ao dia da sua atividade mais antiga. Qual fonte aparece em cada dia é decidido à parte, em [qual valor vence](../which-figure-wins/).

## Arquivos importados

Um arquivo não tem origem para consultar, então não há o que sincronizar: o arquivo é guardado quando você o importa.

## Gravações saindo

Uma atividade que você grava pode ser enviada ao intervals.icu. Ela entra numa fila, e um envio que falhou é tentado de novo sozinho. A espera dobra a cada tentativa, partindo de {{fact uploads.firstRetrySeconds}} segundos, e tem teto de {{fact uploads.longestWaitMinutes}} minutos. Depois de {{fact uploads.automaticRetries}} tentativas automáticas, o envio fica parado como falho e espera por você. Um envio que falha nunca perde a gravação.

## Remover uma fonte

Remover uma fonte faz com que ela pare de adicionar qualquer coisa. Isso não apaga o que ela trouxe: as atividades e os números continuam na biblioteca, e adicionar a fonte de volta usa a mesma linha. Os últimos limiares, o peso e os dados de perfil dela também continuam guardados, e só respondem quando nenhuma fonte conectada e nenhum dia de bem-estar fornece o número. Adicionar a fonte de volta os devolve ao primeiro lugar.
