---
title: Trocar planos com o intervals.icu
description: O que o Veloq recebe do seu calendário no intervals.icu, o que você pode mudar lá, o que é enviado, o que fica no Veloq e o que se perde.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Uma conta no intervals.icu tem um calendário. O Veloq lê tudo, guarda no celular e mostra ao lado do seu próprio plano. Enviar as suas próprias entradas para esse calendário é outro passo, ele vem desligado, e nada sai do celular para o calendário até você ligar.

## O que é recebido

Todo evento do calendário é recebido, de todo tipo, e é guardado por inteiro. Uma sincronização de rotina lê {{fact sync.calendarDaysBack}} dias para trás e {{fact sync.calendarDaysOn}} dias para a frente por completo. Uma vez por dia ela também lê um índice do calendário inteiro, então um evento de qualquer ano fica guardado. Um evento que sumiu do intervals.icu deixa de aparecer daqui para a frente, e o Veloq guarda o conteúdo dele. Num dia passado com uma atividade ele ainda aparece, marcado como **{{label activity.places.status.goneUndated}}**.

Receber é igual com a chave ligada ou desligada, e não grava nada no intervals.icu.

## No que cada tipo vira

| No intervals.icu | No Veloq | Alterado aqui | Enviado pelo Veloq |
|---|---|---|---|
| Treino | Sessão | Sim | Sim |
| Prova A, B ou C | Prova, com a sua letra | Sim, a letra também | Sim |
| Nota | Nota nos seus dias, ou a nota da semana | Palavras e dias | Sim |
| Férias | Tempo de folga ao longo dos seus dias | Palavras e dias | Sim |
| Doente, lesionado | Marcado como doente ou lesionado, bloqueado | Não | Nunca |
| Meta | Ao lado do planejado e do feito | Não | Nunca |
| Início de temporada, plano | Marcador, e o nome do plano nas suas semanas | Não | Nunca |
| Configurações de condicionamento e limiar | Uma linha no dia | Não | Nunca |
| Qualquer outro tipo | O nome e os dias | Não | Nunca |

Um tipo marcado com "Nunca" fica como foi recebido e não é alterado por um envio. O que o Veloq não conhece é guardado e não aparece.

## O que você pode mudar num evento recebido

Num evento recebido, **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** e **{{label weekPlan.standInHide}}** mudam só o Veloq. O original fica guardado, e **{{label weekPlan.standInOriginal}}** o põe de volta. Essas escolhas ficam guardadas no celular e estão nos seus backups.

Com a chave ligada, uma alteração num evento recebido também pode ir para o intervals.icu. Só os campos que você mudou são enviados, e só onde o intervals.icu deixa você mudá-los:

| Evento | Mover | Nome | Palavras, passos, tempo | Excluir |
|---|---|---|---|---|
| Criado pelo Veloq | Sim | Sim | Sim | Sim |
| Seu, criado no intervals.icu | Sim | Sim | Sim | Pergunta antes |
| Criado por outra pessoa, não bloqueado | Sim | Pergunta antes | Pergunta antes | Pergunta antes |
| Bloqueado lá | Não | Não | Não | Não |
| Metas, temporada, plano, configurações, doente ou lesionado | Não | Não | Não | Não |

Onde um envio não é permitido, a alteração fica no Veloq e a folha do dia diz por quê, por exemplo **{{label planExchange.line.locked}}**.

Excluir um evento recebido no intervals.icu pergunta antes e avisa que ele não pode ser restaurado lá. A exclusão é enviada {{fact plan.exchangeUndoSeconds}} segundos depois do toque, então o Desfazer fica disponível até lá. Se você usar o Desfazer depois do envio, a entrada volta ao Veloq e vai de novo para o intervals.icu como um evento novo.

## O que fica no Veloq

- Uma entrada que você marca como só no Veloq.
- Uma meta, e um tempo de folga que ainda não tem fim.
- Uma entrada sem dia.
- Uma entrada passada que não foi marcada quando a chave foi ligada.
- Qualquer coisa que você mudou no Veloq com a chave desligada, até você marcá-la ou enviá-la pela folha do dia dela.
- Uma alteração num evento recebido, ou um pareamento, que o intervals.icu não aceita.

## Ligar

A chave é **{{label planExchange.switch}}** no grupo **{{label planExchange.group}}** de **{{label planReminder.pageTitle}}**, e só aparece com uma conta no intervals.icu.

{{walk settings-plan-exchange}}

Ligá-la abre uma lista intitulada **{{label planExchange.listTitle}}**. Ela traz cada entrada que ainda não tem evento no intervals.icu, cada uma com uma caixa. Entradas passadas, entradas alteradas com a chave desligada e pareamentos feitos antes de hoje ficam recolhidos sob uma linha cada, desmarcados. Uma entrada que já está no intervals.icu, como depois de uma restauração, é ligada ao seu evento e comparada, e é contada numa só linha.

O que é enviado de cada entrada é o dia, o esporte, as palavras, o tempo, a distância, os passos e a nota. Quem puder ver aquele calendário no intervals.icu vê tudo isso. No máximo {{fact plan.exchangeDayLimit}} entradas vão para um mesmo dia. As que passam disso são recusadas, com o motivo na entrada.

### As duas permissões

**{{label planExchange.continue}}** abre uma página no intervals.icu que pede duas permissões juntas.

| Permissão | Para que serve | Se for recusada |
|---|---|---|
| Escrita no calendário | Enviar as suas entradas e alterações | A chave continua desligada, com uma linha dizendo por quê. Nada é enviado |
| Escrita em atividades | Enviar pareamentos, qual atividade respondeu a qual entrada | As entradas ainda vão. Os pareamentos ficam no Veloq, e **{{label planExchange.allow}}** pede de novo |

Entrar pede só acesso de leitura. Uma chave de API pessoal já tem as duas permissões e não mostra página nenhuma. Entrar na conta nunca pede menos do que o celular já tem.

## Pareamentos

Um pareamento é a sua própria afirmação de que uma atividade respondeu a uma entrada. Ele só é enviado quando a entrada está no intervals.icu e a atividade também está lá. Um pareamento feito antes da chave, ou restaurado, só é enviado se você o marcou na lista. Um que o intervals.icu já tem definido de outro jeito nunca é substituído. Um pareamento que você remove no Veloq não é removido no intervals.icu, e continua removido no Veloq.

## Quando os dois lados mudam

- Campos diferentes são combinados. Uma alteração no intervals.icu num campo que você não tocou é trazida, e os seus campos alterados são enviados.
- Uma entrada passada, pareada ou bloqueada nunca é alterada por uma rodada de sincronização. A folha do dia dela diz que ela mudou no intervals.icu e oferece **{{label planExchange.useTheirs}}**.
- Quando os dois lados mudaram o mesmo campo, o Veloq envia o seu e guarda o deles. A folha do dia mostra os dois, e **{{label planExchange.useTheirs}}** ou **{{label planExchange.keepMine}}** responde.
- Palavras que não podem ser separadas de novo em nota e passos byte a byte nunca são reconstruídas. Elas são guardadas inteiras.
- Onde o intervals.icu calcula um campo por conta própria, como um tempo a partir de passos por tempo, o Veloq não envia o campo e não o traz de volta.

## Quando um evento sumiu do intervals.icu

Uma entrada cujo evento foi excluído lá mantém o seu lugar no Veloq e mostra **{{label planExchange.line.removedThere}}**. Ela não é enviada de novo a menos que você escolha **{{label planExchange.sendAgain}}**. Mais de {{fact plan.exchangeBrake}} eventos encontrados sumidos numa só rodada param a rodada para eles. Nada é aplicado, e um item no painel de notificações pergunta. Uma exclusão que você mesmo fez é contada à parte e nunca é parada.

## Desligar

Desligar a chave para todo envio. O Veloq pergunta o que fazer com o que já enviou:

- **Deixá-los lá.** Os eventos ficam no intervals.icu. Cada vínculo fica parado, então ligar a chave de novo os liga e compara e não envia nada duas vezes.
- **Remover os que o Veloq adicionou.** O Veloq exclui esses eventos pelo id e mais nada, depois desliga. Os eventos criados em outro lugar nunca são tocados. A linha de estado faz a contagem regressiva do que falta remover. Toda entrada fica no Veloq de qualquer jeito.

## Depois de uma restauração

A chave fica desligada depois de uma restauração, numa biblioteca nova e em outra conta. Ela nomeia a conta para a qual envia, e um backup não é uma conta. Os vínculos voltam sem confirmação e sem pergunta, então a primeira rodada depois de uma restauração não envia nada e não altera nenhum evento. Ligue a chave de novo para escolher o que vai.

## O que se perde

| Entrada | No intervals.icu |
|---|---|
| Passos com uma meta de frequência cardíaca em batimentos por minuto | Uma porcentagem da frequência cardíaca de limiar quando há uma guardada, senão o passo vai sem a meta |
| Uma meta em unidades que o intervals.icu não lê | O passo vai sem ela |
| Um passo que espera um toque | Palavras |
| Um treino de força | As séries como palavras. No Veloq elas continuam séries |
| O tempo-alvo de uma prova | Uma linha na descrição |
| Um tempo digitado ao lado de passos por tempo, ou uma distância ao lado de passos por tempo | Não é enviado. O intervals.icu o calcula a partir dos passos |
| Uma linha de nota que se lê como um passo | Enviada com um marcador, para continuar sendo palavras |

Nada se perde no Veloq. A entrada guarda todos os campos, e a folha do dia dela nomeia o que não atravessou.

## A única coisa enviada com a chave desligada

Uma gravação iniciada a partir de um treino recebido envia o número desse treino com o upload, para o intervals.icu poder parear os dois. É a única escrita, não precisa de nenhuma permissão nova, e era igual na 0.4.1.

A [política de privacidade](/privacy/) diz o mesmo sobre o que sai do celular. Para as entradas em si, veja [a tela Plano](../../fitness/the-plan-screen/).
