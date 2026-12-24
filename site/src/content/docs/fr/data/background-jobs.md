---
title: Tâches d'arrière-plan
description: Ce que liste l'écran des tâches d'arrière-plan, ce que montre la page d'une tâche, et ce que le détail d'une exécution dit sur sa fin.
sidebar:
  order: 1
translatedFrom: 66a64b25e5afe480fafa80f508131b0574e577e4
claims:
  - says: The screen lists every background job in rows of one shape, grouped, each with its state, a progress bar and what it waits for.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Veloq fait certaines choses sans qu'on le lui demande : il récupère les nouvelles activités, télécharge les mesures qui leur manquent, trouve tes sections et écrit les sauvegardes. L'écran des tâches d'arrière-plan liste ce travail et dit ce que fait chaque tâche.

## La liste

L'écran s'ouvre depuis la barre qui sort du repère des tâches d'arrière-plan, en haut des Réglages. Il contient une ligne par tâche, toutes de la même forme : le nom de la tâche, son état, une barre de progression pendant qu'elle tourne, et ce qu'elle attend quand elle ne tourne pas. Les tâches sont rangées en groupes : **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** et **{{label backgroundJobs.group.backupsAndExports}}**.

## La page d'une tâche

Appuyer sur une ligne ouvre la page de cette tâche. Elle dit à quoi sert la tâche, puis montre :

- **{{label backgroundJobs.page.progress}}** : combien d'activités sont faites sur le total et, pendant qu'elle tourne, la cadence et le temps restant.
- **{{label backgroundJobs.page.limits}}** : la part des requêtes du jour vers intervals.icu que la tâche a utilisée et quand elle se remet à zéro, une pause quand le serveur ou la limite de requêtes l'a arrêtée, et la tâche derrière laquelle elle attend.
- **{{label backgroundJobs.errors.title}}** : ce qui n'a pas marché, regroupé par raison avec un compteur. Appuyer sur une raison ouvre les activités qui ont échoué pour elle.
- **{{label backgroundJobs.page.runs}}** : les exécutions les plus récentes, chacune avec le moment où elle a eu lieu, ce qu'elle a fait, comment elle s'est terminée et combien de temps elle a pris.

Une commande qui ne peut pas être utilisée dit pourquoi : la tâche attend derrière une autre, la correspondance des routes est désactivée, il n'y a rien à faire, tu es hors ligne ou déconnecté, ou une pause dure jusqu'à une heure qu'elle nomme.

{{walk background-job-page}}

## Le détail d'une exécution

Appuyer sur une exécution ouvre son détail :

- **{{label backgroundJobs.run.why}}** : la raison pour laquelle l'exécution s'est terminée, et ce qu'elle a laissé pour une exécution ultérieure, ou qu'elle n'a rien laissé.
- **{{label backgroundJobs.run.when}}** : quand elle a commencé et fini, et combien de temps elle a pris.
- **{{label backgroundJobs.run.counts}}** : combien d'activités elle a prises en charge, ajoutées, modifiées et retirées, et combien ont échoué.
- **{{label backgroundJobs.errors.title}}** : les erreurs qu'elle a laissées, comme sur la page de la tâche.

{{walk background-job-run}}

Une exécution se termine de l'une de ces façons :

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- Elle a échoué, avec la raison indiquée.

Une exécution enregistrée avant que Veloq ne garde la fin de chacune dit « {{label backgroundJobs.run.end.unknown}} ».
