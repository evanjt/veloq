---
title: Tarefas em segundo plano
description: O que a tela de tarefas em segundo plano lista, o que a página de uma tarefa mostra e o que o detalhe de uma execução diz sobre como ela terminou.
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Você raramente precisa fazer algo. O Veloq faz algum trabalho sem ser pedido: busca atividades novas, baixa as leituras que faltam nelas, encontra suas seções e grava backups. A tela de tarefas em segundo plano diz se algo disso precisa de você, depois o que está rodando e o que está esperando.

## Abrindo a tela

O ícone das tarefas em segundo plano fica na barra de título de Início, Fitness, Insights, Mapa e Ajustes. Toque nele e a barra que se abre a partir dele leva à tela.

## A manchete

A tela abre com uma linha. **{{label backgroundJobs.headlineNothing}}** significa que nenhuma tarefa está esperando por você. Senão, ela diz, por exemplo, "1 tarefa precisa de você". Abaixo, uma segunda linha conta o que está rodando e o que está esperando, como "2 rodando, 3 esperando".

{{walk background-jobs}}

## O que cada bloco pede de você

- **{{label backgroundJobs.needsYou}}**: uma tarefa que parou antes da hora, uma presa por uma chave Garmin que foi recusada, ou a troca automática da Garmin depois de se desligar sozinha. Abra e use o controle que ela oferece. Nada mais na tela pede que você aja.
- **{{label backgroundJobs.runningNow}}**: tarefas trabalhando agora, com uma barra e uma contagem. Não precisam de nada de você.
- **{{label backgroundJobs.waitingBlock}}**: tarefas com trabalho a fazer que recomeçam sozinhas, quando a cota de pedidos do dia é renovada, quando você volta a ficar online ou quando outra tarefa termina. Cada linha diz o que ela espera.
- **{{label backgroundJobs.recent}}**: as três últimas execuções que adicionaram, alteraram ou removeram algo. Tocar numa abre essa execução.

Uma tarefa aparece em um bloco só. Uma tarefa que você pausou aparece como **{{label backgroundJobs.row.paused}}** e fica em Todas as tarefas até você retomá-la.

## Todas as tarefas

**{{label backgroundJobs.allJobs}}** começa recolhido. Abra para ver todas as outras tarefas, nos grupos **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** e **{{label backgroundJobs.group.backupsAndExports}}**. Cada linha diz quando a tarefa rodou pela última vez, ou "{{label backgroundJobs.notNeededYet}}" quando ela não teve nada a fazer. Muitas tarefas ficam paradas para sempre. Uma tarefa de um recurso que você não usa nunca roda.

## Depois de uma atualização ou de uma restauração

Duas tarefas em **{{label backgroundJobs.group.libraryUpkeep}}** só têm trabalho quando uma atualização ou uma restauração deixa algum para trás. No resto do tempo, elas descansam.

| Tarefa | O que faz |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Calcula os melhores esforços, os tempos nas zonas, os valores das curvas e a linha do mapa das atividades guardadas antes de o Veloq guardá-los, a partir do que já está no seu celular. A barra dela conta atividades. **{{label backgroundJobs.controls.runNow}}** a inicia na hora. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Traz o resto da sua biblioteca depois de uma reconstrução. A sincronização, a busca de seções e os downloads esperam por ela, e as linhas deles a nomeiam. Ela não pode ser parada, senão eles buscariam de novo o que ela está trazendo. |

## A página de uma tarefa

Tocar numa linha abre a página da tarefa. Ela diz para que a tarefa serve e depois mostra:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: a seção Fonte nomeia o serviço de onde a tarefa tira os dados: intervals.icu, Garmin, o servidor de tiles do mapa ou os lugares que você escolheu para os backups. Uma tarefa que não pede a nenhum serviço mostra "{{label backgroundJobs.page.source.thisDevice}}". A sincronização, os downloads de leituras e de altitude e a nova busca também mostram "{{label backgroundJobs.page.source.weather}}". O clima chega dentro dos dados de atividade que o intervals.icu já envia. Nenhuma tarefa o consulta.
- **{{label backgroundJobs.page.progress}}**: quantas atividades estão prontas do total e, enquanto roda, o ritmo e o tempo restante.
- **{{label backgroundJobs.page.limits}}**: a parte dos pedidos do dia ao intervals.icu que a tarefa usou e quando renova, uma pausa forçada quando o servidor ou o limite de pedidos a parou, e a tarefa atrás da qual ela espera.
- **{{label backgroundJobs.errors.title}}**: o que deu errado, agrupado por motivo com uma contagem. Tocar num motivo abre as atividades que falharam por ele.
- **{{label backgroundJobs.page.runs}}**: as execuções mais recentes, cada uma com quando rodou, o que fez, como terminou e quanto tempo levou. **{{label backgroundJobs.page.olderRuns}}** traz as anteriores a elas.

Uma espera é dita uma vez, sob o título, como "Os downloads de hoje foram consumidos por outros dados de atividade, retoma às 11:18". **{{label backgroundJobs.page.limits}}** guarda a parte usada e quando renova, e um controle que não pode ser usado dá o seu próprio motivo.

**{{label backgroundJobs.jobTitle.originalFiles}}** diz por que existe: a partir da versão 0.5, o Veloq guarda no celular o arquivo original de cada atividade, para que a sua biblioteca seja sua para fazer backup. Os arquivos chegam poucos por vez, em segundo plano, e nada mais espera por eles.

### Deixar de lado uma atividade que falhou

Algumas atividades nunca vão baixar: o servidor as recusa toda vez, ou o arquivo não pode ser lido. Nos downloads de trajeto, leituras, altitude e arquivo original, cada atividade numa lista de erros tem **{{label backgroundJobs.errors.leaveAlone}}**. A tarefa então para de pedi-la e de contá-la como erro, e **{{label backgroundJobs.controls.retryFailed}}** a deixa de fora. Nada é apagado.

As atividades deixadas de lado são contadas no fim dos erros. Tocar nessa linha as lista, cada uma com **{{label backgroundJobs.errors.askAgain}}**, que a devolve aos erros. Uma versão nova da atividade no intervals.icu a devolve sozinha.

A busca na Garmin oferece Pausar e Cancelar execução enquanto roda. Uma pausa dura até você retomar, e Retomar continua do mês que a busca alcançou. Cancelar execução encerra a passada e não retém nada. Quando a Garmin recusa a chave, a página oferece um link para a página da Garmin, onde a chave é trocada.

**{{label backgroundJobs.jobTitle.garminSwap}}** só tem uma linha em **{{label backgroundJobs.group.syncAndDownloads}}** enquanto a atualização da Garmin está escolhida nos recursos experimentais. **{{label backgroundJobs.controls.pause}}** e **{{label backgroundJobs.controls.resume}}** ligam e desligam a troca automática, a mesma chave da página da Garmin, e **{{label backgroundJobs.controls.runNow}}** examina na hora as últimas 48 horas de importações da Garmin. Quando a Garmin ou o intervals.icu recusa uma troca, a chave se desliga sozinha, a linha passa para **{{label backgroundJobs.needsYou}}** e a página dela diz por quê. Retomar a liga de novo.

O que cada controle faz:

- **{{label backgroundJobs.controls.pause}}** impede a tarefa de pedir mais até você retomá-la.
- **{{label backgroundJobs.controls.resume}}** continua de onde parou.
- **{{label backgroundJobs.controls.runNow}}** inicia a tarefa agora, em vez de esperar a vez dela. Também é oferecido depois de um cancelamento, na reconstrução, no mapa offline e nos envios de gravações.
- **{{label backgroundJobs.controls.cancelRun}}** encerra a execução no próximo ponto seguro. O que um cancelamento perde depende da tarefa. Uma busca de seções cancelada descarta o trabalho até ali, um backup cancelado descarta o arquivo que estava sendo gravado, uma reconstrução cancelada espera até você tocar em **{{label backgroundJobs.controls.runNow}}** ou até a próxima abertura, e uma importação cancelada mantém o que já foi guardado.
- **{{label backgroundJobs.controls.slowerPace}}** devolve a recuperação de uma atualização ao ritmo mais lento, que cabe na cota diária.
- **{{label backgroundJobs.controls.retryFailed}}** tenta de novo as atividades das quais a tarefa desistiu.
- **{{label backgroundJobs.controls.downloadMoreToday}}** deixa a tarefa de arquivos originais usar o que resta dos pedidos de hoje, além da quantia diária de costume, e inicia uma passada na hora. A linha sob ele diz quantos a mais usa. Quando hoje não tem espaço, ele fica esmaecido com a hora em que o dia renova. Está na página de arquivos originais e em Pondo em dia, em Backup & restore.

Um controle que não pode ser usado diz por quê: a tarefa espera atrás de outra, a correspondência de rotas está desligada, não há nada a fazer, você está offline ou desconectado, ou uma pausa dura até um horário que ela informa.

{{walk background-job-page}}

## O backup

A tarefa de backup roda enquanto o Veloq grava o arquivo de backup no celular e enquanto envia uma cópia a cada destino. Gravar o arquivo não é o fim. Um destino que não recebeu a sua cópia impede a tarefa de aparecer como concluída:

- Enquanto uma cópia ainda é devida, a tarefa espera, e a próxima sincronização, abertura ou reconexão a envia de novo. Offline, ela espera pela conexão.
- Um destino que recusa o login, está cheio ou não pode ser alcançado na sua pasta ou caminho precisa de você na hora. A tarefa passa para o bloco que precisa de você e nomeia esse destino.
- Um destino que não respondeu só precisa de você depois de falhar por três dias, então uma noite offline nunca fica vermelha. A tela Backup & restore dá a mesma resposta.

Na página do próprio backup, **{{label backgroundJobs.page.destinations}}** lista cada destino. Um que recebeu a cópia mostra enviado, com a hora. Um que deve uma cópia mostra devida desde uma data, com **{{label backgroundJobs.page.sendAgain}}**, que tenta de novo as cópias devidas. **{{label backgroundJobs.page.backupSettings}}** abre os ajustes do backup, onde você escolhe os destinos.

Cancelar execução também para o envio, quando o destino em andamento termina. Os destinos que ela não alcançou ainda devem a cópia.

## O detalhe de uma execução

Tocar numa execução abre o detalhe dela:

- **{{label backgroundJobs.run.why}}**: o motivo de a execução ter terminado, e o que ela deixou para uma execução posterior, ou que não deixou nada.
- **{{label backgroundJobs.run.when}}**: quando começou e terminou, e quanto tempo levou.
- **{{label backgroundJobs.run.counts}}**: o que ela assumiu, adicionou, alterou, aposentou e falhou, cada um na unidade que a tarefa conta, como atividades, seções, tiles ou arquivos. Uma contagem que a tarefa não mede não aparece. Uma reconstrução cujas contagens esperam pela altitude mostra **{{label backgroundJobs.run.countsOwed}}** no lugar delas, até o download terminar.

- **{{label backgroundJobs.run.size}}**: para uma tarefa que roda em partes, a **{{label backgroundJobs.run.partLabel}}** que ela levou (o registro, as atividades ou o bem-estar de um backup, o terreno ou o relevo de um mapa offline) e os **{{label backgroundJobs.run.bytes}}**, em unidades decimais. A linha da execução na página da tarefa mostra os mesmos dois em uma linha. Uma execução de antes de o Veloq guardá-los não mostra nenhum.
- **{{label backgroundJobs.run.phases}}**: para uma execução que cronometrou as suas etapas, cada etapa na ordem em que rodou com o tempo que levou. Uma etapa de menos de um segundo diz isso.

Uma sincronização nomeia as atividades que adicionou e alterou, conta como aposentadas as que saíram do intervals.icu e deixa uma execução registrada mesmo quando só removeu. As atividades removidas são nomeadas no próprio histórico da atividade.

Sob as contagens, a execução nomeia o que tocou, um grupo para cada tipo de coisa e o que ela fez com ele. **{{label backgroundJobs.run.groups.trigger}}** nomeia as atividades que a acordaram. As seções e rotas que ela formou, recortou de novo, juntou ou desfez vêm dos seus próprios históricos, então uma seção que você recortou à mão no mesmo segundo continua sendo sua e não aparece como da execução. Cada grupo dá a sua contagem completa e as primeiras 50, e **{{label backgroundJobs.run.showMore}}** traz o resto.

Tocar numa seção abre exatamente essa mudança no histórico da seção, o que vale também para uma seção que já não existe. Uma rota, uma atividade e uma gravação abrem as suas próprias páginas. Uma atividade removida depois aparece pelo nome e não abre nada.

Os erros de uma importação nomeiam o motivo do próprio arquivo: não é uma atividade, uma rota, mudou desde a varredura, deixado de fora, não decodificou, criptografado, grande demais ou formato não compatível. Uma execução que tocou uma importação abre as entradas dessa importação.

O que falhou é a lista da própria execução: cada item com o motivo da falha, ainda ali depois que uma execução posterior o resolve. Uma execução de antes de o Veloq guardar o que cada execução tocou diz "{{label backgroundJobs.run.notListed}}" e mostra no lugar **{{label backgroundJobs.errors.title}}** ainda em pé daquele momento.

**{{label backgroundJobs.run.openJob}}** leva à página da tarefa, onde ficam os controles dela.

{{walk background-job-run}}

Uma execução termina de uma destas formas:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, para um mapa offline.
- Falhou, com o motivo informado.

Uma execução registrada antes de o Veloq guardar o fim de cada execução diz "{{label backgroundJobs.run.end.unknown}}".

## O que a verificação da biblioteca encontrou

A página da verificação da biblioteca abre com uma frase sobre a última verificação: quando rodou e se não achou nada de errado, reconstruiu um índice, achou linhas que quebram as regras da biblioteca, achou danos, ou não pôde rodar e vai tentar de novo. Os índices que ela reconstruiu e as linhas que o SQLite informou ficam atrás de **Detalhes técnicos**.

Uma reconstrução da biblioteca que não conseguiu manter algumas atividades tem uma linha nessa página. Toque nela para listar o que se perdeu, cada atividade por dia, esporte e fonte.

## O registro completo

**{{label backgroundJobs.log.open}}**, a última linha da tela, abre tudo o que o Veloq andou fazendo, da mais nova para a mais antiga e agrupado por dia. Uma execução e as seções, rotas e atividades que ela mudou formam uma entrada. Uma mudança que nenhuma execução fez fica sozinha: uma seção que você renomeou, uma atividade que a sua fonte tirou. Os avisos de atividades novas, as verificações da Garmin, um arquivo de biblioteca reconstruído, uma atualização do app, um backup restaurado e uma limpeza de dados derivados também ganham uma linha.

Os chips no alto restringem a **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** ou **{{label backgroundJobs.log.filter.problems}}**. As execuções que não mudaram nada e as miudezas ficam fora do caminho até você ligar **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** traz as entradas anteriores às mostradas.

Tocar numa entrada abre aquilo de que ela trata: uma execução abre o detalhe dela, e uma seção, rota ou atividade abre a sua própria página. Uma que a biblioteca já não guarda é texto simples e não abre nada.

A página de uma tarefa termina com **{{label backgroundJobs.log.openJob}}**, que abre o registro só com as execuções dessa tarefa.

O rodapé diz quando o registro começa. O registro pertence à biblioteca neste celular e nenhum backup o leva, então um backup restaurado o começa de novo. Sair da conta o esvazia.
