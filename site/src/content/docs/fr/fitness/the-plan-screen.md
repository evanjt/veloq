---
title: L'écran Plan
description: Une semaine de ton plan à côté de ce que tu as fait, comment l'ouvrir, et comment ajouter à la semaine ou en copier une autre.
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

Le plan d'une semaine se trouve dans l'onglet Fitness, sous la forme de la carte **{{label weekPlan.title}}**. L'écran **{{label plan.title}}** est la même semaine en grand, avec ce que tu avais prévu à côté de ce que tu as fait.

## Comment y aller

Deux chemins mènent à l'écran :

- **{{label plan.open}}**, au pied de la carte **{{label weekPlan.title}}**. Il ouvre la semaine que la carte montre, donc fais d'abord défiler la carte vers une autre semaine et l'écran suit.
- **{{label plan.title}}** dans le menu en haut de l'onglet Fitness. Il ouvre cette semaine.

{{walk fitness-plan}}

## Les trois chiffres

En haut de l'écran, sous les dates de la semaine :

- **{{label plan.planned}}** est le temps prévu additionné, avec le nombre d'entrées qui avaient un temps à ajouter (une ligne sous le chiffre dit par exemple « 3 sur 4 avec durée »). Une entrée sans temps compte quand même comme une entrée, elle n'ajoute simplement rien.
- **{{label plan.done}}** est le temps de chaque activité de la semaine, **{{label plan.allActivities}}**, prévue ou non.
- **{{label plan.target}}** est l'objectif de la semaine. Un objectif de temps pour tous les sports s'affiche comme un temps. Tout autre ensemble d'objectifs affiche leur nombre, et une semaine sans objectif affiche un tiret.

Un tiret n'importe où sur l'écran veut dire qu'aucune source n'a donné ce chiffre. Veloq ne le remplace pas par une estimation.

## La note de la semaine

**{{label plan.weekNote}}** montre la première note de ton plan sur la semaine, ou un tiret quand il n'y en a pas.

## Les jours

Chaque jour de la semaine a une ligne, et un jour avec plusieurs entrées en a plusieurs. Une entrée montre son sport, son nom et deux colonnes, **{{label plan.columnPlanned}}** et **{{label plan.columnDone}}**. Touche-en une pour ouvrir son jour.

Sur la fiche du jour, une entrée dont l'enregistrement a suivi les étapes a aussi une ligne par étape, prévu à côté de fait, dans les mots de l'étape. Une étape que l'enregistrement n'a jamais atteinte affiche **{{label activityDetail.planSteps.notReached}}**. Rien n'est noté, coché ni coloré.

Un jour sans rien de prévu montre un plus. Touche-le pour ajouter une entrée à ce jour. Les entrées sans jour sont à la fin, sous **{{label weekPlan.anyDay}}**.

Quand le jour d'une entrée est passé et qu'aucune activité n'y a été rattachée, sa colonne fait affiche un tiret, qui se lit **{{label plan.noActivityPaired}}**. Une entrée encore à venir n'affiche encore rien.

Ouvre un jour et chaque entrée a un petit tableau, **{{label weekPlan.planned}}** à gauche et **{{label weekPlan.done}}** à droite, sans écart, pourcentage ni couleur entre les deux. Les lignes sont **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** et **{{label metrics.trainingLoad}}**, puis une ligne par exercice pour une séance de musculation, avec les séries prévues à côté de celles que tu as notées. Un chiffre qu'aucune source n'a donné est un tiret, jamais une estimation. Une entrée sans rien de prévu perd la colonne prévue.

**{{label plan.otherActivities}}** compte ce que tu as fait et qu'aucune entrée n'a réclamé. Touche-le pour les ouvrir.

Une séance ouverte de cette semaine a, à côté de **{{label weekPlan.start}}**, **{{label weekPlan.placesRow}}**. Il ouvre tes propres routes et sections qui démarrent à moins de 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, la mieux adaptée à cette séance d'abord, dix au plus. Chaque ligne tient sur une ligne : nom, longueur, distance, et pourquoi elle convient, avec la valeur prévue à côté de celle du lieu. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** et **{{label weekPlan.placesClimbs}}** restreignent la liste aux sections de ce genre. Ouvrir la feuille ne demande jamais ta position. Elle utilise une position que le téléphone détient déjà, sinon elle regarde autour de l'endroit où tu pars d'habitude, et dit laquelle. **{{label weekPlan.placesNearMe}}** s'affiche quand aucune position n'a été utilisée, et son toucher est le seul qui puisse la demander. **{{label weekPlan.startHere}}** sur une ligne de route ouvre Enregistrer pour cette séance avec la route déjà suivie, et la liste des routes d'Enregistrer s'ouvre alors avec **{{label recording.routeOverlay.fitsPlan}}**. Une ligne de section n'a pas ce bouton, car une section ne se suit pas sur le téléphone.

Tu as décidé mardi où faire les côtes de samedi ? **{{label weekPlan.placeChoose}}** sur une ligne garde cette route ou cette section sur la séance, et la feuille du jour montre alors son nom là où se trouvait **{{label weekPlan.placesRow}}**. **{{label weekPlan.start}}** sur une séance avec une route choisie ouvre Enregistrer avec cette route déjà suivie. La ligne choisie affiche **{{label weekPlan.placeClear}}**, qui retire le choix. Chaque changement a un Annuler. Le choix fait partie de ton plan : il va dans chaque sauvegarde et revient avec une restauration. Une section retirée plus tard, ou une route regroupée ailleurs, cesse simplement de s'afficher, et réapparaît si la détection la ramène.

## Les courses

Une course porte sa lettre en toutes lettres : **{{label weekPlan.raceNoLetter}}**, puis A, B ou C, sur la semaine, sur son jour et dans les semaines. Une course sans lettre dit simplement **{{label weekPlan.raceNoLetter}}**.

Touche une course pour ouvrir sa propre fiche plutôt que son jour. Elle compte à rebours jusqu'à la ligne de départ depuis ton propre aujourd'hui : un nombre de jours à venir, **{{label plan.race.today}}** le jour même, et **{{label plan.race.past}}** une fois passée. En dessous viennent **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** et **{{label plan.race.finish}}**, chacun tenant sa place avec un tiret jusqu'à ce qu'il y ait quelque chose à montrer, et ta note si tu en as écrit une.

**{{label plan.race.finish}}** est le temps d'horloge des activités rattachées à la course, arrêts compris. Une course en plusieurs parties, disons une nage, un vélo et une course à pied, additionne ses parties et liste chacune sous **{{label plan.race.legs}}**. Si une partie n'a pas de temps d'horloge, le temps d'arrivée reste vide au lieu d'être deviné.

Depuis la fiche :

- **{{label weekPlan.start}}** lance l'enregistrement, pour une course de cette semaine à laquelle rien n'est encore rattaché.
- **{{label weekPlan.chooseActivity}}** lui rattache une activité que tu as déjà faite.
- **{{label weekPlan.edit}}** ouvre une course à toi dans l'éditeur. Une course venue d'une source ne change que là.
- **{{label plan.race.weeksBefore}}** ouvre les semaines avec celle de la course au pied, pour que la préparation soit au-dessus.

La prochaine course est aussi en tête de la liste des semaines. Touche-la pour ouvrir la même fiche.

## Déplacer et copier une entrée

Garde le doigt sur une entrée à toi pour ouvrir son menu : **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** et **{{label weekPlan.remove}}**. Un lecteur d'écran liste les mêmes choix comme actions de la ligne. Une entrée venue d'une source n'a pas de menu. Une séance d'intervals.icu peut quand même être changée dans Veloq seul depuis son jour, comme le dit la section suivante.

**{{label weekPlan.pickDay}}** et **{{label weekPlan.copyTitle}}** ouvrent une fiche avec une semaine à parcourir et ses jours. La fiche dit ce qui arrivera sur le jour, combien de copies sont nouvelles et combien correspondent déjà à une entrée, avant que tu confirmes. Un déplacement ou une copie qui remplirait trop une semaine est refusé en entier.

## Séances d'intervals.icu

Une séance que ton coach ou un plan d'entraînement a mise sur intervals.icu appartient à intervals.icu, donc Veloq ne la change pas là-bas. Ouvre son jour et tu peux quand même l'adapter à la semaine que tu vis vraiment, dans Veloq seul :

- **{{label weekPlan.standInMove}}** la met sur un autre jour. Les intervalles de jeudi peuvent devenir ceux de samedi.
- **{{label weekPlan.standInChange}}** change son nom, sa durée, son heure de départ ou sa description.
- **{{label weekPlan.standInHide}}** la retire de la semaine.

Sous la séance, une ligne dit ce qui s'est passé, par exemple « Changed in Veloq. intervals.icu still has Tuesday. » **{{label weekPlan.standInOriginal}}** annule ton changement et montre la séance comme intervals.icu l'a. Chacune de ces actions a son propre Annuler, et une séance masquée revient avec.

Une séance changée compte une fois dans les chiffres de la semaine, au jour où tu l'as mise. Une séance masquée n'est dans aucun. Ton changement est gardé dans Veloq et dans sa sauvegarde. Tant que ton plan n'est pas tenu à jour avec intervals.icu, il n'y est jamais envoyé. La description que tu vois est celle du coach avec ta modification par-dessus, jamais une copie raccourcie.

### Quand ton plan est tenu à jour

Avec **{{label planExchange.switch}}** activé, sur la page du plan d'entraînement, les boutons disent **{{label weekPlan.exchangeMove}}** et **{{label weekPlan.exchangeChange}}**, et le changement part vers intervals.icu en plus de s'afficher ici aussitôt. Masquer reste dans Veloq.

Avec l'interrupteur activé, le jour d'une séance reçue propose aussi **{{label planExchange.deleteAction}}**. Il demande d'abord, sous **{{label planExchange.deleteTitle}}**, car intervals.icu ne peut pas rendre une séance supprimée, et quelqu'un d'autre la regarde peut-être là-bas. **{{label planExchange.deleteConfirm}}** masque la séance ici tout de suite et montre un Annuler pendant quelques secondes. Annule dans ce délai et rien n'est envoyé. Le délai écoulé, Veloq supprime la séance sur intervals.icu, et elle reste masquée ici pour de bon. **{{label common.cancel}}** n'écrit rien.

Si intervals.icu refuse, la séance reste sur ton calendrier, se redessine ici, et le panneau de notifications le dit. Une séance déjà disparue là-bas est simplement disparue.

Une suppression encore due n'est pas gardée dans une sauvegarde.

Veloq relit l'événement juste avant d'envoyer, et n'envoie que les champs que tu as changés. Un déplacement envoie le nouveau début et la nouvelle fin ensemble, du même nombre de jours. Un renommage envoie le nom. Les étiquettes, la couleur, les pièces jointes et le reste de la description du coach restent tels quels. Dès qu'intervals.icu répond avec ton changement, la séance s'affiche comme intervals.icu l'a.

Si quelqu'un a changé le même champ sur intervals.icu depuis ton changement, rien n'est envoyé. La ligne sous la séance dit qu'elle a changé des deux côtés, et tu choisis **{{label planExchange.useTheirs}}** ou **{{label planExchange.keepMine}}**. Une séance faite par quelqu'un d'autre demande avant que son nom ou sa description change là-bas, puisque cette personne la voit aussi.

Certaines choses restent dans Veloq, et la ligne le dit :

- Une séance que sa source verrouille. Les boutons gardent leurs noms « dans Veloq seul ».
- Une modification de la description quand la description a changé sur intervals.icu depuis. Tes autres changements partent quand même.
- Des étapes que tu as remplacées, puisque sur intervals.icu les étapes vivent dans la description.
- Un changement qu'intervals.icu refuse. Il n'est pas réessayé avant que tu le demandes.

Un changement fait quand le suivi était désactivé, ou revenu avec une restauration, n'est pas envoyé de lui-même. Son jour propose **{{label planExchange.sendChange}}**.

Si intervals.icu change la séance ensuite, la ligne dessous le dit. Un enregistrement démarré depuis une séance changée n'est pas lié à l'événement d'intervals.icu, puisque ce que tu as fait n'est plus ce qu'elle prévoyait.

Les marques de maladie et de blessure sont montrées telles que reçues et ne peuvent être ni changées ni masquées.

## Quand ton entrée et une entrée reçue sont la même séance

Tu as planifié une séance toi-même et ton coach a mis la même sur intervals.icu. Ouvre le jour de ton entrée et **{{label weekPlan.sameAsPick}}** liste les séances reçues de la semaine. Choisis-en une et les deux se dessinent comme une seule : ton entrée, avec la ligne « Identique à la séance et son nom sur intervals.icu » dessous, qui prend l'activité qui a répondu à l'une ou l'autre. Rien n'est envoyé à intervals.icu et aucun texte ne bouge.

**{{label weekPlan.notTheSame}}** reprend la parole, et les deux entrées se redessinent chacune. Chacune a son propre Annuler. Le mot est gardé dans Veloq et dans sa sauvegarde. Les marques de maladie et de blessure ne sont jamais proposées.

## Répéter une séance

Sous **{{label weekPlan.more}}** dans la fiche d'entrée, **{{label weekPlan.repeats}}** transforme une séance en série. Choisis **{{label weekPlan.repeatEveryWeek}}** ou **{{label weekPlan.repeatEverySecond}}**, coche des jours de semaine en plus, et règle le nombre de semaines. La fiche dit combien d'entrées elle ajoutera et la date de la dernière, et une répétition qui remplirait trop une semaine est refusée en entier.

Chaque entrée d'une série est la sienne, avec sa propre séance, donc en changer une ne change jamais les autres sauf si tu le demandes. Sur une entrée de série, **{{label weekPlan.scopeOne}}** est le choix par défaut pour une modification, un déplacement et une suppression. **{{label weekPlan.scopeLater}}** atteint l'entrée et toutes les suivantes, et dit d'abord combien vont changer. Les entrées antérieures restent comme elles étaient.

## Copier une semaine

**{{label weekPlan.copy}}** prend les lignes d'une semaine passée, ce que tu y as vraiment fait, ou les séances et notes datées qu'intervals.icu y avait planifiées, et les ajoute à la semaine à l'écran. Fais défiler la semaine en haut de la fiche pour les ajouter à une autre semaine, ce qui copie les séances et notes datées de toute la semaine source. Une séance planifiée se copie telle que tu la vois ici, changée ou masquée dans Veloq comprise, avec son sport, son nom, sa durée, sa distance et son jour. Ses étapes ne sont pas copiées. Sans compte intervals.icu, le choix n'est pas proposé.

## Déplacer une semaine

**{{label weekPlan.moveWeekTitle}}**, dans le menu en haut, déplace tout ce que tu as écrit dans la semaine à l'écran vers la semaine où tu défiles, mais pas les entrées auxquelles une activité a déjà répondu.

## Tenir le plan à jour avec intervals.icu

Avec un compte intervals.icu, la page **{{label planReminder.pageTitle}}** des Réglages a un groupe **{{label planExchange.group}}** avec un seul interrupteur, **{{label planExchange.switch}}**. Il est désactivé jusqu'à ce que tu l'actives, et tes propres entrées restent dans Veloq tant qu'il l'est.

{{walk settings-plan-exchange}}

L'activer ouvre une liste avant que rien soit envoyé, intitulée **{{label planExchange.listTitle}}**. Elle compte les entrées qui partiront, et **{{label planExchange.all}}** coche ou décoche celles à venir. Chaque entrée a sa propre case. Deux sortes sont repliées sous une ligne chacune, et **{{label planExchange.show}}** les ouvre, **{{label planExchange.fold}}** les referme :

- Les entrées passées, qui démarrent décochées.
- Les entrées changées pendant que l'interrupteur était désactivé, qui démarrent décochées.

Si tu as des activités rattachées avant aujourd'hui, une ligne de plus dit combien, et sa case décide si ces rattachements partent aussi. **{{label planExchange.continue}}** l'active avec ce qui est coché, et **{{label planExchange.notNow}}** le laisse désactivé.

Ce qui est envoyé, c'est le jour, le sport, le texte, la durée, la distance, les étapes et la note de chaque entrée. Quiconque peut voir ce calendrier sur intervals.icu les voit. Les objectifs, les absences et les entrées sans jour ne sont jamais envoyés. Une séance déjà sur intervals.icu n'est pas envoyée deux fois.

Il faut deux autorisations sur intervals.icu, demandées ensemble sur une page : écrire le calendrier et écrire les activités. Sans écrire le calendrier, l'interrupteur reste désactivé, la page le dit, et rien n'est envoyé. Sans écrire les activités, tes entrées partent quand même, mais les rattachements restent dans Veloq, et **{{label planExchange.allow}}** redemande l'autorisation. Une clé d'API personnelle a déjà les deux.

Sous l'interrupteur, une ligne dit où il en est : quand il a envoyé pour la dernière fois, combien d'entrées attendent, ou combien sont déjà sur intervals.icu pendant qu'il est désactivé. Le désactiver arrête l'envoi et laisse tout ce qui est déjà sur intervals.icu tel quel.

### Chaque entrée sur la fiche du jour

Ouvre un jour et chacune de tes propres entrées a une ligne qui dit où elle en est :

- **{{label planExchange.line.onIntervals}}** : envoyée et identique des deux côtés.
- **{{label planExchange.line.waiting}}** : pas encore envoyée.
- **{{label planExchange.line.changedHere}}** : changée dans Veloq depuis l'envoi. **{{label planExchange.sendChange}}** l'envoie.
- **{{label planExchange.line.changedOnBothBare}}** : changée des deux côtés, avec la version de l'autre côté montrée. **{{label planExchange.useTheirs}}** prend la version d'intervals.icu, et **{{label planExchange.keepMine}}** garde la tienne et l'envoie.
- **{{label planExchange.line.removedThere}}** : retirée d'intervals.icu. L'entrée reste dans Veloq, et **{{label planExchange.sendAgain}}** l'y remet.
- **{{label planExchange.line.refusedBare}}** : intervals.icu l'a refusée, avec sa raison quand il en a donné une. **{{label planExchange.sendChange}}** réessaie.
- **{{label planExchange.line.stays}}** : pas envoyée, parce qu'elle n'était pas cochée, avec la raison quand il y en a une : une entrée passée, une entrée sans jour, un objectif, une absence encore en cours, ou une qui n'existe que dans Veloq.

Rien n'est envoyé au hasard. Une entrée part seulement après que tu as activé l'interrupteur et que tu l'as cochée, ou que tu l'as faite ensuite.

## Réorganiser la semaine

**{{label plan.arrange.menu}}**, dans le menu en haut, fait de chacune de tes propres entrées une ligne que tu peux déplacer. Fais glisser sa poignée vers un autre jour, en la tenant près du haut ou du bas de l'écran pour y défiler, ou touche les flèches haut et bas pour la bouger d'un jour à la fois. Avec une très grande taille de texte, la poignée disparaît et les flèches restent. Les entrées du calendrier d'une source ne bougent pas ici.

**{{label plan.arrange.title}}** prend la place de la barre. Rien n'est écrit avant **{{label common.done}}**, qui envoie toute la semaine comme un seul changement avec un seul Annuler. **{{label common.cancel}}** et Retour quittent le mode, et demandent d'abord quand tu as déplacé quelque chose. Si une entrée a changé ou disparu pendant que tu réorganisais, rien ne bouge et le message la nomme.

## Attribuer les semaines passées

**{{label weekPlan.assignTitle}}**, dans le menu en haut de l'écran, ouvre chaque séance et course passée à laquelle aucune activité ne répond, quatre semaines à la fois. **{{label weekPlan.assignLoadMore}}** remonte plus loin.

Quand exactement une activité du même sport a été faite ce jour-là et qu'aucune autre entrée ouverte de ce sport n'y est, la ligne la nomme. Chaque case démarre vide, et rien n'est attribué avant que tu la coches et que tu appuies sur **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** coche les suggestions et laisse le reste. Une ligne avec plusieurs activités à choisir dit **{{label weekPlan.assignChoose}}** et ouvre la liste. Une entrée sans rien de proche est laissée de côté.

Tout le lot est un seul changement avec un seul Annuler. Si une entrée ou une activité a reçu une réponse pendant que la page était ouverte, rien n'est attribué et la page dit laquelle.

## La barre

Au pied de l'écran, qui reste en place quand la semaine change :

- **{{label weekPlan.previousWeek}}** et **{{label weekPlan.nextWeek}}** avancent d'une semaine à la fois.
- **{{label weekPlan.thisWeek}}** revient à la semaine en cours. Il est grisé quand tu y es déjà.
- **{{label weekPlan.add}}** commence une nouvelle entrée.

Après un changement, le menu en haut propose un Annuler qui le remet comme avant.

## Séances et plans enregistrés

**{{label planLibrary.title}}**, dans le menu en haut, garde ce que tu comptes réutiliser. Il a deux listes.

**{{label planLibrary.workouts}}** contient chaque séance enregistrée, endurance et musculation ensemble, la dernière utilisée en haut. Touche-en une pour ouvrir son constructeur. Garde le doigt dessus pour la renommer, la dupliquer ou la supprimer. Changer une séance enregistrée ne réécrit jamais une semaine : chaque entrée a sa propre copie. Quand des entrées à venir tiennent encore l'ancienne, Veloq propose de les mettre à jour, et laisse tranquilles les entrées passées et celles qui ont reçu une réponse.

**{{label planLibrary.addFromFile}}**, sous les séances, lit un fichier de séance FIT, ZWO, MRC ou ERG et le montre avant que rien soit écrit : la barre des étapes, le nombre d'étapes, le sport et tout ce que le fichier disait qu'une séance d'étapes ne peut pas tenir, comme des messages à l'écran. Un fichier sans sport te demande de choisir course à pied, vélo ou natation. Les objectifs d'un fichier ZWO ou MRC restent un pourcentage de ta FTP, et dans un fichier ERG ou un fichier FIT en watts, ils restent des watts. **{{label planLibrary.addToDay}}** la met sur le jour que tu choisis, et **{{label weekPlan.saveForReuse}}** la garde dans tes séances enregistrées sans jour. Chacun est un changement avec son propre Annuler. Une activité enregistrée est envoyée vers **{{label planLibrary.fileOpenImport}}**, et un fichier de musculation vers l'import de musculation. Un fichier de plus de 512 Ko ou avec plus d'étapes qu'une séance n'en tient est refusé avec la raison.

**{{label planLibrary.plans}}** contient tes plans enregistrés. Pour en faire un, touche **{{label plan.weeks.select}}** dans les semaines, coche les semaines, et touche **{{label planLibrary.saveAsPlan}}**. Un plan prend ce que prend la copie d'une semaine : les séances et les notes sur un jour. Les courses, les absences, les objectifs, la note de la semaine, les activités rattachées, les liens et les répétitions sont laissés de côté. Chaque séance entre en entier, donc un plan reste comme tu l'as enregistré, quoi qu'il arrive ensuite à la séance.

Un plan enregistré s'ouvre comme ses semaines, « Semaine 2 sur 8 », sans dates. Modifie une entrée avec la même fiche que n'importe quelle autre. Cela ne change que le plan, jamais ton calendrier.

**{{label planLibrary.beginPlan}}** ne demande qu'une chose : commencer un lundi, ou finir sur une course déjà dans ton plan, pour qu'une préparation de huit semaines à un semi-marathon se termine la semaine de la course. Il liste chaque semaine qu'il remplit, ce qu'il ajoute et ce qui est déjà là. Il ne fait qu'ajouter. Une entrée égale à une déjà dans la semaine est laissée de côté, et si une semaine serait trop pleine, rien n'est écrit et la semaine est nommée. Le plan entier s'annule avec un seul Annuler.

Supprimer un plan enregistré laisse les entrées déjà ajoutées depuis lui. Veloq ne livre aucun plan de son cru.
