---
title: A tela Plano
description: Uma semana do seu plano ao lado do que você fez, como abri-la e como acrescentar à semana ou copiar outra.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

O plano de uma semana fica na aba Condicionamento, no cartão **{{label weekPlan.title}}**. A tela **{{label plan.title}}** é a mesma semana em tamanho grande, com o que você planejou ao lado do que você fez.

## Como chegar lá

Dois caminhos:

- **{{label plan.open}}**, no pé do cartão **{{label weekPlan.title}}**. Abre a semana que o cartão está mostrando, então passe o cartão para outra semana antes e a tela acompanha.
- **{{label plan.title}}** no menu no topo da aba Condicionamento. Abre esta semana.

{{walk fitness-plan}}

## Os três números

No topo da tela, sob as datas da semana:

- **{{label plan.planned}}** é o tempo planejado somado, com quantas entradas tinham um tempo para somar (uma legenda sob o número diz, por exemplo, "3 de 4 com tempo"). Uma entrada sem tempo continua contando como entrada, só não soma nada.
- **{{label plan.done}}** é o tempo de todas as atividades da semana, **{{label plan.allActivities}}**, planejadas ou não.
- **{{label plan.target}}** é a meta da semana. Uma meta de tempo para todos os esportes aparece como tempo. Qualquer outro conjunto de metas mostra quantas são, e uma semana sem metas mostra um traço.

Um traço em qualquer lugar da tela quer dizer que nenhuma fonte deu aquele número. O Veloq não o preenche com um palpite.

## A nota da semana

**{{label plan.weekNote}}** mostra a primeira nota da semana no seu plano, ou um traço quando não há nenhuma.

## Os dias

Cada dia da semana tem uma linha, e um dia com várias entradas tem várias. Uma entrada mostra o esporte, o nome e duas colunas, **{{label plan.columnPlanned}}** e **{{label plan.columnDone}}**. Toque numa para abrir o dia dela.

Na folha do dia, uma entrada cuja gravação seguiu os passos dela também tem uma linha por passo, o planejado ao lado do feito, nas palavras do próprio passo. Um passo que a gravação nunca alcançou aparece como **{{label activityDetail.planSteps.notReached}}**. Nada é pontuado, marcado nem colorido.

Um dia sem nada planejado mostra um sinal de mais. Toque nele para adicionar uma entrada àquele dia. As entradas sem dia ficam em **{{label weekPlan.anyDay}}**, no final.

Quando o dia de uma entrada já passou e nenhuma atividade foi pareada com ela, a coluna de feito mostra um traço, que é lido como **{{label plan.noActivityPaired}}**. Uma entrada ainda por vir não mostra nada ali por enquanto.

Abra um dia e cada entrada ganha uma pequena tabela, com **{{label weekPlan.planned}}** à esquerda e **{{label weekPlan.done}}** à direita, sem diferença, porcentagem nem cor entre elas. As linhas são **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** e **{{label metrics.trainingLoad}}**, depois uma linha por exercício numa sessão de força, com as séries que você planejou ao lado das séries que você registrou. Um número que nenhuma fonte deu é um traço, nunca um palpite. Uma entrada sem nada planejado perde a coluna do planejado.

**{{label plan.otherActivities}}** conta o que você fez e nenhuma entrada reivindicou. Toque para abri-las.

Uma sessão aberta desta semana tem, ao lado de **{{label weekPlan.start}}**, **{{label weekPlan.placesRow}}**. Ele abre suas próprias rotas e seções que começam a menos de 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, primeiro a que melhor se encaixa naquela sessão, no máximo dez. Cada linha é uma linha só: nome, comprimento, a que distância e por que se encaixa, com o valor planejado ao lado do valor do lugar. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** e **{{label weekPlan.placesClimbs}}** limitam a lista às seções desse tipo. Abrir a folha nunca pede sua localização. Ela usa uma posição que o telefone já tem, senão olha em volta de onde você costuma sair, e diz qual. **{{label weekPlan.placesNearMe}}** aparece quando nenhuma posição foi usada, e o toque nele é o único que pode pedir. **{{label weekPlan.startHere}}** numa linha de rota abre Gravar para aquela sessão com a rota já seguida, e a lista de rotas de Gravar abre então com **{{label recording.routeOverlay.fitsPlan}}**. Uma linha de seção não tem esse botão, porque uma seção não se segue no telefone.

Decidiu na terça onde fará os tiros de subida de sábado? **{{label weekPlan.placeChoose}}** numa linha mantém aquela rota ou seção na sessão, e a folha do dia mostra então o nome dela onde estava **{{label weekPlan.placesRow}}**. **{{label weekPlan.start}}** numa sessão com rota escolhida abre Gravar com aquela rota já seguida. A linha escolhida diz **{{label weekPlan.placeClear}}**, que tira a escolha. Cada mudança tem um Desfazer. A escolha faz parte do seu plano, então vai em todo backup e volta com uma restauração. Uma seção que é aposentada depois, ou uma rota reagrupada, simplesmente deixa de aparecer, e volta se a detecção a trouxer de novo.

## Provas

Uma prova leva a sua letra em palavras: **{{label weekPlan.raceNoLetter}}**, depois A, B ou C, na semana, no dia dela e em Semanas. Uma prova sem letra diz apenas **{{label weekPlan.raceNoLetter}}**.

Toque numa prova para abrir a folha própria dela em vez do dia. Ela faz a contagem regressiva até a largada a partir do seu próprio hoje: um número de dias à frente, **{{label plan.race.today}}** no dia e **{{label plan.race.past}}** depois que passou. Abaixo ficam **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** e **{{label plan.race.finish}}**, cada um guardando o lugar com um traço até haver algo para mostrar, e a sua nota quando você escreveu uma.

**{{label plan.race.finish}}** é o tempo de relógio das atividades pareadas com a prova, paradas incluídas. Uma prova feita em partes, digamos natação, trecho de bike e corrida, soma as partes e lista cada uma em **{{label plan.race.legs}}**. Se alguma parte não tem tempo de relógio, o tempo final fica em branco em vez de chutado.

A partir da folha:

- **{{label weekPlan.start}}** começa a gravá-la, numa prova desta semana sem nada pareado ainda.
- **{{label weekPlan.chooseActivity}}** pareia com ela uma atividade que você já fez.
- **{{label weekPlan.edit}}** abre uma prova sua no editor. Uma prova vinda de uma fonte só muda lá.
- **{{label plan.race.weeksBefore}}** abre Semanas com a semana da prova no pé, de modo que a preparação fique acima dela.

A próxima prova também encabeça a lista de Semanas. Toque nela para abrir a mesma folha.

## Mover e copiar uma entrada

Mantenha pressionada uma entrada sua para abrir o menu dela: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** e **{{label weekPlan.remove}}**. Um leitor de tela lista as mesmas opções como ações na linha. Uma entrada que veio de uma fonte não tem menu. Um treino do intervals.icu ainda pode ser alterado só no Veloq a partir do dia dele, como diz a próxima seção.

**{{label weekPlan.pickDay}}** e **{{label weekPlan.copyTitle}}** abrem uma folha com uma semana para percorrer e os dias dela. A folha diz o que vai cair no dia, e quantas cópias são novas e quantas já coincidem com uma entrada ali, antes de você confirmar. Um movimento ou cópia que lotaria uma semana é recusado por inteiro.

## Treinos do intervals.icu

Um treino que o seu treinador ou um plano de treino pôs no intervals.icu pertence ao intervals.icu, então o Veloq não o altera lá. Abra o dia dele e você ainda pode adaptá-lo à semana que você está realmente tendo, só no Veloq:

- **{{label weekPlan.standInMove}}** o põe em outro dia. Os intervalados de quinta podem virar os de sábado.
- **{{label weekPlan.standInChange}}** muda o nome, o tempo, a hora de início ou a descrição.
- **{{label weekPlan.standInHide}}** o tira da semana.

Sob o treino, uma linha diz o que aconteceu, como "Alterado no Veloq. O intervals.icu ainda tem terça." **{{label weekPlan.standInOriginal}}** desfaz a sua alteração e mostra o treino como o intervals.icu o tem. Cada uma dessas ações tem o seu próprio Desfazer, e um treino oculto volta com ele.

Um treino alterado conta uma vez nos números da semana, no dia em que você o pôs. Um treino oculto não está em nenhum deles. A sua alteração fica guardada no Veloq e no backup dele. Enquanto o seu plano não é mantido em sincronia com o intervals.icu, ela nunca é enviada para lá. A descrição que você vê é a do próprio treinador com a sua edição por cima, nunca uma cópia reduzida.

### Quando o seu plano é mantido em sincronia

Com **{{label planExchange.switch}}** ligado, na página Plano de treino, os botões passam a dizer **{{label weekPlan.exchangeMove}}** e **{{label weekPlan.exchangeChange}}**, e a alteração vai para o intervals.icu além de aparecer aqui na hora. Ocultar continua só no Veloq.

Com a chave ligada, o dia de um treino recebido também oferece **{{label planExchange.deleteAction}}**. Ele pergunta antes, sob **{{label planExchange.deleteTitle}}**, porque o intervals.icu não consegue restaurar um treino excluído, e outra pessoa pode estar vendo esse treino lá. **{{label planExchange.deleteConfirm}}** oculta o treino aqui na hora e mostra um Desfazer por alguns segundos. Desfaça nesse tempo e nada é enviado. Quando o tempo acaba, o Veloq exclui o treino no intervals.icu, e ele continua oculto aqui para sempre. **{{label common.cancel}}** não grava nada.

Se o intervals.icu recusar, o treino continua no seu calendário, volta a aparecer aqui, e o painel de notificações avisa. Um treino que já não existia lá simplesmente some.

Uma exclusão ainda pendente não entra no backup.

O Veloq lê o evento de novo logo antes de enviar e envia só os campos que você alterou. Um movimento envia o novo início e o novo fim juntos, pelo mesmo número de dias. Renomear envia o nome. Etiquetas, cor, anexos e o resto da descrição do treinador ficam como estão. Quando o intervals.icu responde com a sua alteração, o treino aparece como o intervals.icu o tem.

Se alguém alterou o mesmo campo no intervals.icu depois de você alterar o seu, nada é enviado. A linha sob o treino diz que mudou dos dois lados, e você escolhe **{{label planExchange.useTheirs}}** ou **{{label planExchange.keepMine}}**. Um treino que outra pessoa criou pergunta antes de o nome ou a descrição mudarem lá, já que ela também os vê.

Algumas coisas ficam no Veloq, e a linha avisa:

- Um treino que a fonte dele bloqueia. Os botões mantêm os nomes de só no Veloq.
- Uma edição da descrição quando a descrição mudou no intervals.icu desde então. As suas outras alterações ainda vão.
- Passos que você substituiu, já que no intervals.icu os passos vivem dentro da descrição.
- Uma alteração que o intervals.icu recusa. Ela não é tentada de novo até você pedir.

Uma alteração que você fez enquanto a sincronia estava desligada, ou uma que voltou com uma restauração, não é enviada sozinha. O dia dela oferece **{{label planExchange.sendChange}}**.

Se o intervals.icu mudar o treino depois, a linha sob ele avisa. Uma gravação iniciada a partir de um treino alterado não é ligada ao evento do intervals.icu, já que o que você fez não é mais o que ele planejava.

As marcas de doença e lesão aparecem como foram recebidas e não podem ser alteradas nem ocultadas.

## Quando a sua entrada e uma recebida são a mesma sessão

Você planejou um treino por conta própria e o seu treinador pôs o mesmo treino no intervals.icu. Abra o dia da sua própria entrada e **{{label weekPlan.sameAsPick}}** lista as sessões recebidas da semana. Escolha uma e as duas passam a aparecer como uma só: a sua entrada, com a linha "Igual a nome da sessão no intervals.icu" sob ela, recebendo a atividade que respondeu a qualquer uma. Nada é enviado ao intervals.icu e nenhum texto se move.

**{{label weekPlan.notTheSame}}** retira a palavra, e as duas entradas voltam a aparecer separadas. Cada uma tem o seu próprio Desfazer. A palavra fica guardada no Veloq e no backup dele. As marcas de doença e lesão nunca são oferecidas.

## Repetir uma sessão

Em **{{label weekPlan.more}}** na folha da entrada, **{{label weekPlan.repeats}}** transforma uma sessão numa série. Escolha **{{label weekPlan.repeatEveryWeek}}** ou **{{label weekPlan.repeatEverySecond}}**, marque os dias da semana extras que quiser e ajuste o número de semanas. A folha diz quantas entradas vai adicionar e a data da última, e uma repetição que lotaria uma semana é recusada por inteiro.

Cada entrada de uma série é só dela, com o seu próprio treino, então mudar uma nunca muda as outras a menos que você peça. Numa entrada de série, **{{label weekPlan.scopeOne}}** é o padrão para uma edição, um movimento e uma remoção. **{{label weekPlan.scopeLater}}** alcança a entrada e todas as seguintes, e diz antes quantas vão mudar. As entradas anteriores ficam como estavam.

## Copiar uma semana

**{{label weekPlan.copy}}** pega as linhas de uma semana anterior, o que você realmente fez nela, ou as sessões e notas datadas que o intervals.icu planejou para ela, e as adiciona à semana na tela. Passe a semana no topo da folha para adicioná-las a outra semana, o que copia as sessões e notas datadas da semana de origem inteira. Uma sessão planejada é copiada como você a vê aqui, inclusive alterada ou oculta no Veloq, com o esporte, o nome, o tempo, a distância e o dia. Os passos dela não são copiados. Sem uma conta no intervals.icu a opção não é oferecida.

## Mover uma semana

**{{label weekPlan.moveWeekTitle}}**, no menu no topo, move tudo o que você escreveu na semana na tela para a semana que você escolher, mas não as entradas que uma atividade já respondeu.

## Manter o plano em sincronia com o intervals.icu

Com uma conta no intervals.icu, a página **{{label planReminder.pageTitle}}** nas Configurações tem um grupo **{{label planExchange.group}}** com uma chave só, **{{label planExchange.switch}}**. Ela vem desligada até você ligar, e as suas próprias entradas ficam no Veloq enquanto estiver desligada.

{{walk settings-plan-exchange}}

Ligá-la abre uma lista antes de qualquer envio, intitulada **{{label planExchange.listTitle}}**. Ela conta as entradas que vão e **{{label planExchange.all}}** marca ou desmarca as que estão por vir. Cada entrada tem a sua própria caixa. Dois tipos ficam recolhidos sob uma linha cada, e **{{label planExchange.show}}** os abre e **{{label planExchange.fold}}** os fecha de novo:

- Entradas passadas, que começam desmarcadas.
- Entradas que mudaram enquanto a chave estava desligada, que começam desmarcadas.

Se você tem atividades pareadas antes de hoje, uma linha a mais diz quantas, e a caixa dela decide se esses pareamentos também vão. **{{label planExchange.continue}}** liga a chave com o que está marcado, e **{{label planExchange.notNow}}** a deixa desligada.

O que é enviado é o dia, o esporte, as palavras, o tempo, a distância, os passos e a nota de cada entrada. Quem puder ver aquele calendário no intervals.icu vê tudo isso. Metas, tempo de folga e entradas sem dia nunca são enviados. Uma sessão que já está no intervals.icu não é enviada duas vezes.

Ela precisa de duas permissões no intervals.icu, pedidas juntas numa só página: escrita no calendário e escrita em atividades. Sem a escrita no calendário a chave continua desligada e a página avisa, e nada é enviado. Sem a escrita em atividades as suas entradas ainda vão, mas os pareamentos ficam no Veloq, e **{{label planExchange.allow}}** pede a permissão de novo. Uma chave de API pessoal já tem as duas.

Sob a chave, uma linha diz como as coisas estão: quando enviou pela última vez, quantas entradas esperam, ou quantas já estão no intervals.icu enquanto ela está desligada. Desligar a chave para de enviar e deixa tudo o que já está no intervals.icu como está.

### Cada entrada na folha do dia

Abra um dia e cada uma das suas entradas tem uma linha dizendo como está:

- **{{label planExchange.line.onIntervals}}**: enviada e igual dos dois lados.
- **{{label planExchange.line.waiting}}**: ainda não enviada.
- **{{label planExchange.line.changedHere}}**: alterada no Veloq depois de enviada. **{{label planExchange.sendChange}}** a envia.
- **{{label planExchange.line.changedOnBothBare}}**: alterada dos dois lados, com a versão do outro lado à mostra. **{{label planExchange.useTheirs}}** fica com a versão do intervals.icu, e **{{label planExchange.keepMine}}** mantém a sua e a envia.
- **{{label planExchange.line.removedThere}}**: retirada do intervals.icu. A entrada continua no Veloq, e **{{label planExchange.sendAgain}}** a põe de volta lá.
- **{{label planExchange.line.refusedBare}}**: o intervals.icu a recusou, com o motivo quando ele deu um. **{{label planExchange.sendChange}}** tenta de novo.
- **{{label planExchange.line.stays}}**: não enviada, porque não foi marcada, com o motivo quando há um: uma entrada passada, uma entrada sem dia, uma meta, um tempo de folga ainda em andamento ou uma que existe só no Veloq.

Nada aqui é enviado por adivinhação. Uma entrada só vai depois de você ligar a chave e marcá-la, ou de a criar depois.

## Reorganizar a semana

**{{label plan.arrange.menu}}**, no menu no topo, transforma cada uma das suas entradas numa linha que você pode embaralhar. Arraste a alça dela para outro dia, segurando perto do topo ou do pé da tela para rolar até lá, ou toque nas setas para cima e para baixo para mover um dia por vez. Com tamanhos de texto muito grandes a alça some e as setas ficam. As entradas do calendário de uma fonte não se movem aqui.

**{{label plan.arrange.title}}** toma o lugar da barra. Nada é gravado até **{{label common.done}}**, que envia a semana inteira como uma só alteração com um só Desfazer. **{{label common.cancel}}** e Voltar saem do modo, e perguntam antes quando você moveu alguma coisa. Se uma entrada mudou ou sumiu enquanto você reorganizava, nada se move e a mensagem a nomeia.

## Atribuir semanas passadas

**{{label weekPlan.assignTitle}}** no menu no topo da tela abre todas as sessões e provas passadas que nenhuma atividade responde, quatro semanas por vez. **{{label weekPlan.assignLoadMore}}** vai mais para trás.

Onde exatamente uma atividade do mesmo esporte foi feita naquele dia e nenhuma outra entrada em aberto desse esporte está nele, a linha a nomeia. Toda caixa começa vazia, e nada é atribuído até você marcar e tocar em **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** marca as sugestões e deixa o resto. Uma linha com várias atividades para escolher diz **{{label weekPlan.assignChoose}}** e abre a lista. Uma entrada sem nada por perto fica de fora.

O lote inteiro é uma só alteração com um só Desfazer. Se alguma entrada ou atividade foi respondida enquanto a página estava aberta, nada é atribuído e a página diz qual.

## A barra

No pé da tela, que fica no lugar quando a semana muda:

- **{{label weekPlan.previousWeek}}** e **{{label weekPlan.nextWeek}}** passam uma semana por vez.
- **{{label weekPlan.thisWeek}}** volta à semana atual. Fica esmaecido quando você já está nela.
- **{{label weekPlan.add}}** começa uma nova entrada.

Depois de uma alteração, o menu no topo oferece um Desfazer para ela, que a põe de volta.

## Treinos e planos salvos

**{{label planLibrary.title}}**, no menu no topo, guarda o que você planeja usar de novo. Tem duas listas.

**{{label planLibrary.workouts}}** reúne todos os treinos salvos, de resistência e de força juntos, com o que você usou por último no topo. Toque num para abrir o construtor dele. Mantenha pressionado para renomear, duplicar ou excluir. Mudar um treino salvo nunca reescreve uma semana: cada entrada tem a sua própria cópia. Quando entradas por vir ainda guardam a antiga, o Veloq se oferece para atualizá-las, e deixa em paz as passadas e as já respondidas.

**{{label planLibrary.addFromFile}}**, sob os treinos, lê um arquivo de treino FIT, ZWO, MRC ou ERG e o mostra antes de gravar qualquer coisa: a barra de passos, o número de passos, o esporte e tudo o que o arquivo dizia e um treino de passos não consegue guardar, como mensagens na tela. Um arquivo que não nomeia esporte pede que você escolha corrida, pedal ou natação. As metas num arquivo ZWO ou MRC continuam sendo uma porcentagem do seu FTP, e num arquivo ERG ou num FIT em watts continuam sendo watts. **{{label planLibrary.addToDay}}** o põe no dia que você escolher, e **{{label weekPlan.saveForReuse}}** o guarda nos seus treinos salvos, sem dia. Cada um é uma só alteração com o seu próprio Desfazer. Uma atividade gravada é enviada para **{{label planLibrary.fileOpenImport}}**, e um arquivo de força para a importação de força. Um arquivo com mais de 512 KB ou com mais passos do que um treino comporta é recusado com o motivo.

**{{label planLibrary.plans}}** reúne os seus planos salvos. Para criar um, toque em **{{label plan.weeks.select}}** em Semanas, marque as semanas e toque em **{{label planLibrary.saveAsPlan}}**. Um plano leva o que copiar uma semana leva: sessões e notas num dia. Provas, tempo de folga, metas, a nota da semana, atividades pareadas, vínculos e repetições ficam de fora. Cada treino entra inteiro, então um plano continua como você o salvou, aconteça o que acontecer com o treino depois.

Um plano salvo abre como as suas semanas, "Semana 2 de 8", sem datas. Edite uma entrada com a mesma folha de qualquer outra entrada. Isso muda só o plano, nunca o seu calendário.

**{{label planLibrary.beginPlan}}** pergunta uma só coisa: começar numa segunda-feira ou terminar numa prova que já está no seu plano, de modo que uma preparação de oito semanas para uma meia maratona termine na semana da prova. Ele lista cada semana que preenche, o que acrescenta e o que já está lá. Ele só acrescenta. Uma entrada igual a uma que já está na semana fica de fora, e se uma semana ficasse cheia demais nada é gravado e a semana é nomeada. O plano inteiro sai de volta com um só Desfazer.

Excluir um plano salvo deixa as entradas já adicionadas a partir dele. O Veloq não traz planos próprios.
