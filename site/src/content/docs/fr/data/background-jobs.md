---
title: Tâches d'arrière-plan
description: Ce que liste l'écran des tâches d'arrière-plan, ce que montre la page d'une tâche, et ce que le détail d'une exécution dit sur sa fin.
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

Tu as rarement quelque chose à faire. Veloq fait certaines choses sans qu'on le lui demande : il récupère les nouvelles activités, télécharge les mesures qui leur manquent, trouve tes sections et écrit les sauvegardes. L'écran des tâches d'arrière-plan dit si quelque chose a besoin de toi, puis ce qui tourne et ce qui attend.

## Ouvrir l'écran

Le repère des tâches d'arrière-plan se trouve dans la barre de titre d'Accueil, de Forme, d'Insights, de Carte et des Réglages. Appuie dessus et la barre qui en sort ouvre l'écran.

## Le titre

L'écran s'ouvre sur une ligne. **{{label backgroundJobs.headlineNothing}}** veut dire qu'aucune tâche ne t'attend. Sinon elle dit, par exemple, « 1 tâche a besoin de toi ». Dessous, une seconde ligne compte ce qui tourne et ce qui attend, comme « 2 en cours, 3 en attente ».

{{walk background-jobs}}

## Ce que chaque bloc te demande

- **{{label backgroundJobs.needsYou}}** : une tâche arrêtée en route, une tâche retenue par une clé Garmin refusée, ou le remplacement automatique Garmin après qu'il s'est désactivé de lui-même. Ouvre-la et utilise la commande proposée. Rien d'autre sur l'écran ne te demande d'agir.
- **{{label backgroundJobs.runningNow}}** : les tâches qui travaillent, avec une barre et un compte. Elles n'ont rien à te demander.
- **{{label backgroundJobs.waitingBlock}}** : des tâches avec du travail à faire, qui reprennent d'elles-mêmes quand la part de requêtes du jour est rétablie, quand tu es de nouveau en ligne ou quand une autre tâche se termine. Chaque ligne dit ce qu'elle attend.
- **{{label backgroundJobs.recent}}** : les trois dernières exécutions qui ont ajouté, modifié ou retiré quelque chose. Un appui ouvre l'exécution.

Une tâche n'apparaît que dans un seul bloc. Une tâche que tu as mise en pause affiche **{{label backgroundJobs.row.paused}}** et reste sous Toutes les tâches jusqu'à ce que tu la reprennes.

## Toutes les tâches

**{{label backgroundJobs.allJobs}}** est replié au départ. Déplié, il liste toutes les autres tâches, dans les groupes **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** et **{{label backgroundJobs.group.backupsAndExports}}**. Chaque ligne dit quand la tâche a tourné pour la dernière fois, ou « {{label backgroundJobs.notNeededYet}} » quand elle n'a rien eu à faire. Beaucoup de tâches restent au repos pour de bon. Une tâche pour une fonction que tu n'utilises pas ne tourne jamais.

## Après une mise à jour ou une restauration

Deux tâches de **{{label backgroundJobs.group.libraryUpkeep}}** n'ont du travail que lorsqu'une mise à jour ou une restauration en laisse. Le reste du temps, elles se reposent.

| Tâche | Ce qu'elle fait |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Calcule les meilleurs efforts, les temps par zone, les chiffres des courbes et la ligne de carte des activités enregistrées avant que Veloq ne les conserve, à partir de ce qui est déjà sur ton téléphone. Sa barre compte les activités. **{{label backgroundJobs.controls.runNow}}** la lance tout de suite. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Rapporte le reste de ta bibliothèque après une reconstruction. La synchronisation, la recherche de sections et les téléchargements l'attendent, et leurs lignes la nomment. Elle ne peut pas être arrêtée, sinon ils téléchargeraient à nouveau ce qu'elle rapporte. |

## La page d'une tâche

Appuyer sur une ligne ouvre la page de cette tâche. Elle dit à quoi sert la tâche, puis montre :

- **{{label backgroundJobs.page.source.intervalsIcu}}** : la section Source nomme le service dont la tâche tire ses données : intervals.icu, Garmin, le serveur de tuiles de carte ou les emplacements choisis pour les sauvegardes. Une tâche qui ne demande aucun service affiche « {{label backgroundJobs.page.source.thisDevice}} ». La synchronisation, les téléchargements des mesures et de l'altitude et le rechargement affichent aussi « {{label backgroundJobs.page.source.weather}} ». La météo arrive dans les données d'activité qu'intervals.icu envoie déjà. Aucune tâche ne la cherche.
- **{{label backgroundJobs.page.progress}}** : combien d'activités sont faites sur le total et, pendant qu'elle tourne, la cadence et le temps restant.
- **{{label backgroundJobs.page.limits}}** : la part des requêtes du jour vers intervals.icu que la tâche a utilisée et quand elle se remet à zéro, une retenue quand le serveur ou la limite de requêtes l'a arrêtée, et la tâche derrière laquelle elle attend.
- **{{label backgroundJobs.errors.title}}** : ce qui n'a pas marché, regroupé par raison avec un compteur. Appuyer sur une raison ouvre les activités qui ont échoué pour elle.
- **{{label backgroundJobs.page.runs}}** : les exécutions les plus récentes, chacune avec le moment où elle a eu lieu, ce qu'elle a fait, comment elle s'est terminée et combien de temps elle a pris. **{{label backgroundJobs.page.olderRuns}}** fait venir celles d'avant.

Une attente est dite une seule fois, sous le titre, par exemple « Les téléchargements du jour sont épuisés par d'autres données d'activité, reprise 11:18 ». **{{label backgroundJobs.page.limits}}** garde la part utilisée et l'heure de remise à zéro, et une commande impossible donne sa propre raison.

**{{label backgroundJobs.jobTitle.originalFiles}}** dit pourquoi elle existe : depuis la version 0.5, Veloq conserve sur ton téléphone le fichier d'origine de chaque activité, pour que ta bibliothèque t'appartienne et reste sauvegardable. Les fichiers arrivent quelques-uns à la fois, en arrière-plan, et rien d'autre ne les attend.

### Laisser de côté une activité en échec

Certaines activités ne se téléchargeront jamais : le serveur les refuse à chaque fois, ou le fichier est illisible. Pour le téléchargement des traces, des mesures, de l'altitude et des fichiers d'origine, chaque activité d'une liste d'erreurs propose **{{label backgroundJobs.errors.leaveAlone}}**. La tâche cesse alors de la demander et de la compter comme une erreur, et **{{label backgroundJobs.controls.retryFailed}}** la laisse de côté. Rien n'est supprimé.

Les activités laissées de côté sont comptées au bas des erreurs. Appuyer sur cette ligne les liste, chacune avec **{{label backgroundJobs.errors.askAgain}}**, qui la remet parmi les erreurs. Une nouvelle version de l'activité sur intervals.icu la remet d'elle-même.

Le rapatriement Garmin propose Pause et Annuler l'exécution pendant qu'il tourne. Une pause dure jusqu'à ce que tu reprennes, et Reprendre repart du mois atteint par le rapatriement. Annuler l'exécution met fin à la passe et ne retient rien. Quand Garmin refuse la clé, la page propose un lien vers la page Garmin, où la clé se remplace.

**{{label backgroundJobs.jobTitle.garminSwap}}** n'a une ligne sous **{{label backgroundJobs.group.syncAndDownloads}}** que lorsque la mise à jour Garmin est choisie dans les fonctions expérimentales. **{{label backgroundJobs.controls.pause}}** et **{{label backgroundJobs.controls.resume}}** désactivent et activent le remplacement automatique, le même interrupteur que sur la page Garmin, et **{{label backgroundJobs.controls.runNow}}** passe en revue tout de suite les imports Garmin des 48 dernières heures. Quand Garmin ou intervals.icu refuse un remplacement, l'interrupteur se désactive de lui-même, la ligne passe sous **{{label backgroundJobs.needsYou}}** et sa page dit pourquoi. Reprendre le réactive.

Ce que fait chaque commande :

- **{{label backgroundJobs.controls.pause}}** empêche la tâche d'en demander davantage jusqu'à ce que tu la reprennes.
- **{{label backgroundJobs.controls.resume}}** repart de là où elle s'était arrêtée.
- **{{label backgroundJobs.controls.runNow}}** lance la tâche tout de suite, sans attendre son tour. Elle est aussi proposée après une annulation, pour la reconstruction, la carte hors ligne et les envois d'enregistrements.
- **{{label backgroundJobs.controls.cancelRun}}** met fin à l'exécution au prochain point sûr. Ce que perd une annulation dépend de la tâche. Une recherche de sections annulée jette son travail jusque-là, une sauvegarde annulée jette le fichier en cours d'écriture, une reconstruction annulée attend que tu appuies sur **{{label backgroundJobs.controls.runNow}}** ou le prochain lancement, et un import annulé garde ce qui est déjà enregistré.
- **{{label backgroundJobs.controls.slowerPace}}** ramène le rattrapage d'une mise à jour au rythme plus lent qui reste dans la part quotidienne.
- **{{label backgroundJobs.controls.retryFailed}}** redemande les activités que la tâche a abandonnées.
- **{{label backgroundJobs.controls.downloadMoreToday}}** laisse la tâche des fichiers d'origine puiser dans ce qui reste des requêtes du jour, au-delà de sa quantité quotidienne habituelle, et lance une passe tout de suite. La ligne dessous dit combien de requêtes de plus elle utilise. Quand le jour n'a plus de place, elle est grisée avec l'heure de remise à zéro. Elle se trouve sur la page des fichiers d'origine et sous Rattrapage dans Sauvegarde et restauration.

Une commande qui ne peut pas servir dit pourquoi : la tâche attend derrière une autre, la mise en correspondance des itinéraires est coupée, il n'y a rien à faire, tu es hors ligne ou déconnecté, ou une retenue dure jusqu'à une heure qu'elle nomme.

{{walk background-job-page}}

## La sauvegarde

La tâche de sauvegarde tourne pendant que Veloq écrit le fichier de sauvegarde sur ton téléphone et pendant qu'il envoie une copie à chaque destination. Le fichier écrit, ce n'est pas fini. Une destination qui n'a pas reçu sa copie empêche la tâche de se dire terminée :

- Tant qu'une copie reste due, la tâche attend, et la prochaine synchronisation, le prochain lancement ou la prochaine reconnexion l'envoie à nouveau. Hors ligne, elle attend la connexion.
- Une destination qui refuse la connexion, qui est pleine, ou que son dossier ou son chemin ne permet pas d'atteindre, a besoin de toi tout de suite. La tâche passe dans le bloc « a besoin de toi » et nomme cette destination.
- Une destination qui n'a pas répondu n'a besoin de toi qu'après trois jours d'échecs, si bien qu'une nuit hors ligne n'est jamais rouge. L'écran Sauvegarde et restauration donne la même réponse.

Sur la page propre à la sauvegarde, **{{label backgroundJobs.page.destinations}}** liste chaque destination. Celle qui a reçu sa copie affiche envoyée, avec l'heure. Celle à qui une copie est due affiche due depuis une date, avec **{{label backgroundJobs.page.sendAgain}}**, qui renvoie les copies dues. **{{label backgroundJobs.page.backupSettings}}** ouvre les réglages de sauvegarde, où tu choisis les destinations.

Annuler l'exécution arrête aussi l'envoi, une fois la destination en cours terminée. Les destinations non atteintes restent dues de leur copie.

## Le détail d'une exécution

Appuyer sur une exécution ouvre son détail :

- **{{label backgroundJobs.run.why}}** : la raison pour laquelle l'exécution s'est terminée, et ce qu'elle a laissé pour une exécution ultérieure, ou qu'elle n'a rien laissé.
- **{{label backgroundJobs.run.when}}** : quand elle a commencé et fini, et combien de temps elle a pris.
- **{{label backgroundJobs.run.counts}}** : ce qu'elle a pris en charge, ajouté, modifié, retiré et ce qui a échoué, chacun dans l'unité que la tâche compte, comme des activités, des sections, des tuiles ou des fichiers. Un compte que la tâche ne mesure pas n'est pas affiché. Une reconstruction dont les comptes attendent l'altitude affiche à leur place **{{label backgroundJobs.run.countsOwed}}**, jusqu'à la fin du téléchargement.
- **{{label backgroundJobs.run.size}}** : pour une tâche qui tourne par parties, la **{{label backgroundJobs.run.partLabel}}** prise (le dossier, les activités ou le bien-être d'une sauvegarde, le terrain ou le relief d'une carte hors ligne) et les **{{label backgroundJobs.run.bytes}}**, en unités décimales. La ligne de l'exécution sur la page de la tâche montre les deux mêmes sur une ligne. Une exécution d'avant que Veloq ne les garde n'affiche ni l'un ni l'autre.
- **{{label backgroundJobs.run.phases}}** : pour une exécution qui a chronométré ses étapes, chaque étape dans l'ordre où elle a eu lieu avec le temps qu'elle a pris. Une étape de moins d'une seconde le dit.

Une synchronisation nomme les activités qu'elle a ajoutées et modifiées, compte comme retirées celles qui ont quitté intervals.icu, et laisse une exécution même quand elle n'a fait que retirer. Les activités retirées sont nommées dans l'historique propre de l'activité.

Sous les comptes, l'exécution nomme ce qu'elle a touché, un groupe par genre de chose et par ce qu'elle en a fait. **{{label backgroundJobs.run.groups.trigger}}** nomme les activités qui l'ont réveillée. Les sections et les itinéraires qu'elle a formés, recoupés, fusionnés ou dissous viennent de leur propre historique, si bien qu'une section que tu recoupes à la main dans la même seconde reste la tienne et n'est pas listée comme celle de l'exécution. Chaque groupe donne son compte complet et ses 50 premiers, et **{{label backgroundJobs.run.showMore}}** fait venir le reste.

Appuyer sur une section ouvre ce changement précis dans l'historique de la section, même pour une section qui n'existe plus. Un itinéraire, une activité et un enregistrement ouvrent leur propre page. Une activité retirée depuis est listée par son nom et n'ouvre rien.

Un import nomme dans ses erreurs la raison propre du fichier : pas une activité, un itinéraire, modifié depuis l'analyse, écarté, illisible, chiffré, trop gros ou format non pris en charge. Une exécution qui a touché un import ouvre les entrées de cet import.

Ce qui a échoué est la liste propre de l'exécution : chaque élément avec la raison de son échec, toujours là après qu'une exécution ultérieure l'a fait passer. Une exécution d'avant le moment où Veloq gardait ce que chaque exécution touchait dit « {{label backgroundJobs.run.notListed}} » et montre à la place les **{{label backgroundJobs.errors.title}}** encore présentes de son temps.

**{{label backgroundJobs.run.openJob}}** mène à la page de la tâche, où se trouvent ses commandes.

{{walk background-job-run}}

Une exécution se termine de l'une de ces façons :

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, pour une carte hors ligne.
- Elle a échoué, avec la raison indiquée.

Une exécution enregistrée avant que Veloq ne garde la fin de chacune dit « {{label backgroundJobs.run.end.unknown}} ».

## Ce qu'a trouvé la vérification de la bibliothèque

La page de la vérification de la bibliothèque s'ouvre sur une phrase sur la dernière vérification : quand elle a eu lieu et si elle n'a rien trouvé d'anormal, a reconstruit un index, a trouvé des lignes qui enfreignent les règles de la bibliothèque, a trouvé des dégâts, ou n'a pas pu tourner et réessaiera. Les index reconstruits et les lignes rapportées par SQLite se trouvent derrière **Technical details**.

Une reconstruction de la bibliothèque qui n'a pas pu garder certaines activités a une ligne sur cette page. Touche-la pour lister ce qui a été perdu, chaque activité par jour, sport et source.

## Le journal complet

**{{label backgroundJobs.log.open}}**, la dernière ligne de l'écran, ouvre tout ce que Veloq a fait, du plus récent au plus ancien et groupé par jour. Une exécution et les sections, itinéraires et activités qu'elle a changés forment une seule entrée. Un changement qu'aucune exécution n'a fait se tient seul : une section que tu as renommée, une activité que ta source a retirée. Les alertes de nouvelles activités, les vérifications Garmin, un fichier de bibliothèque reconstruit, une mise à jour de l'appli, une sauvegarde restaurée et un effacement des données dérivées ont chacun aussi une ligne.

Les pastilles en haut restreignent à **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** ou **{{label backgroundJobs.log.filter.problems}}**. Les exécutions qui n'ont rien changé et les petites choses restent à l'écart jusqu'à ce que tu actives **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** fait venir les entrées d'avant celles affichées.

Appuyer sur une entrée ouvre ce dont elle parle : une exécution ouvre son détail, et une section, un itinéraire ou une activité ouvre sa propre page. Ce que la bibliothèque ne contient plus est du texte simple et n'ouvre rien.

La page d'une tâche se termine par **{{label backgroundJobs.log.openJob}}**, qui ouvre le journal sur les seules exécutions de cette tâche.

Le bas dit quand le journal commence. Le journal appartient à la bibliothèque de ce téléphone et aucune sauvegarde ne le porte, si bien qu'une sauvegarde restaurée le recommence. Se déconnecter le vide.
