---
title: Tarefas em segundo plano
description: O que a tela de tarefas em segundo plano lista, o que a página de uma tarefa mostra e o que o detalhe de uma execução diz sobre como ela terminou.
sidebar:
  order: 1
translatedFrom: dc9db6eaacff1ee7b9c7cf989509b19177401b9b
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Você raramente precisa fazer algo. O Veloq faz algum trabalho sem ser pedido: busca atividades novas, baixa as leituras que faltam nelas, encontra suas seções e grava backups. A tela de tarefas em segundo plano diz se algo disso precisa de você, depois o que está rodando e o que está esperando.

## Abrindo a tela

O ícone das tarefas em segundo plano fica na barra de título de Início, Fitness, Insights, Mapa e Ajustes. Toque nele e a barra que se abre a partir dele leva à tela.

## A manchete

A tela abre com uma linha. **{{label backgroundJobs.headlineNothing}}** significa que nenhuma tarefa está esperando por você. Senão, ela diz, por exemplo, "1 tarefa precisa de você". Abaixo, uma segunda linha conta o que está rodando e o que está esperando, como "2 rodando, 3 esperando".

{{walk background-jobs}}

## O que cada bloco pede de você

- **{{label backgroundJobs.needsYou}}**: uma tarefa que parou antes da hora, ou uma presa por uma chave Garmin que foi recusada. Abra e use o controle que ela oferece. Nada mais na tela pede que você aja.
- **{{label backgroundJobs.runningNow}}**: tarefas trabalhando agora, com uma barra e uma contagem. Não precisam de nada de você.
- **{{label backgroundJobs.waitingBlock}}**: tarefas com trabalho a fazer que recomeçam sozinhas, quando a cota de pedidos do dia é renovada, quando você volta a ficar online ou quando outra tarefa termina. Cada linha diz o que ela espera.
- **{{label backgroundJobs.recent}}**: as três últimas execuções que adicionaram, alteraram ou removeram algo. Tocar numa abre essa execução.

Uma tarefa aparece em um bloco só. Uma tarefa que você pausou aparece como **{{label backgroundJobs.row.paused}}** e fica em Todas as tarefas até você retomá-la.

## Todas as tarefas

**{{label backgroundJobs.allJobs}}** começa recolhido. Abra para ver todas as outras tarefas, nos grupos **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** e **{{label backgroundJobs.group.backupsAndExports}}**. Cada linha diz quando a tarefa rodou pela última vez, ou "{{label backgroundJobs.notNeededYet}}" quando ela não teve nada a fazer. Muitas tarefas ficam paradas para sempre. Uma tarefa de um recurso que você não usa nunca roda.

## A página de uma tarefa

Tocar numa linha abre a página da tarefa. Ela diz para que a tarefa serve e depois mostra:

- **{{label backgroundJobs.page.progress}}**: quantas atividades estão prontas do total e, enquanto roda, o ritmo e o tempo restante.
- **{{label backgroundJobs.page.limits}}**: a parte dos pedidos do dia ao intervals.icu que a tarefa usou e quando renova, uma pausa forçada quando o servidor ou o limite de pedidos a parou, e a tarefa atrás da qual ela espera.
- **{{label backgroundJobs.errors.title}}**: o que deu errado, agrupado por motivo com uma contagem. Tocar num motivo abre as atividades que falharam por ele.
- **{{label backgroundJobs.page.runs}}**: as execuções mais recentes, cada uma com quando rodou, o que fez, como terminou e quanto tempo levou.

A busca na Garmin oferece Pausar e Cancelar execução enquanto roda. Uma pausa dura até você retomar, e Retomar continua do mês que a busca alcançou. Cancelar execução encerra a passada e não retém nada. Quando a Garmin recusa a chave, a página oferece um link para a página da Garmin, onde a chave é trocada.

O que cada controle faz:

- **{{label backgroundJobs.controls.pause}}** impede a tarefa de pedir mais até você retomá-la.
- **{{label backgroundJobs.controls.resume}}** continua de onde parou.
- **{{label backgroundJobs.controls.runNow}}** inicia a tarefa agora, em vez de esperar a vez dela.
- **{{label backgroundJobs.controls.cancelRun}}** encerra a execução no próximo ponto seguro. O que um cancelamento perde depende da tarefa. Uma busca de seções cancelada descarta o trabalho até ali, um backup cancelado descarta o arquivo que estava sendo gravado, uma reconstrução cancelada roda de novo na próxima abertura, e uma importação cancelada mantém o que já foi guardado.
- **{{label backgroundJobs.controls.retryFailed}}** tenta de novo as atividades das quais a tarefa desistiu.

Um controle que não pode ser usado diz por quê: a tarefa espera atrás de outra, a correspondência de rotas está desligada, não há nada a fazer, você está offline ou desconectado, ou uma pausa dura até um horário que ela informa.

{{walk background-job-page}}

## O detalhe de uma execução

Tocar numa execução abre o detalhe dela:

- **{{label backgroundJobs.run.why}}**: o motivo de a execução ter terminado, e o que ela deixou para uma execução posterior, ou que não deixou nada.
- **{{label backgroundJobs.run.when}}**: quando começou e terminou, e quanto tempo levou.
- **{{label backgroundJobs.run.counts}}**: o que ela assumiu, adicionou, alterou, aposentou e falhou, cada um na unidade que a tarefa conta, como atividades, seções, tiles ou arquivos. Uma contagem que a tarefa não mede não aparece.

Uma sincronização nomeia as atividades que adicionou e alterou, conta como aposentadas as que saíram do intervals.icu e deixa uma execução registrada mesmo quando só removeu. As atividades removidas são nomeadas no próprio histórico da atividade.
- **{{label backgroundJobs.errors.title}}**: os erros que ela deixou, como na página da tarefa.

{{walk background-job-run}}

Uma execução termina de uma destas formas:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- Falhou, com o motivo informado.

Uma execução registrada antes de o Veloq guardar o fim de cada execução diz "{{label backgroundJobs.run.end.unknown}}".
