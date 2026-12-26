---
title: Planifier ton entraînement
description: Planifie cette semaine ou une autre, regarde en arrière, attribue ce que tu as fait à ce que tu avais prévu, et reçois un rappel chaque matin. Aucun compte intervals.icu nécessaire.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Un plan dans Veloq est à toi. Écris-le sur le téléphone, change-le quand la semaine part de travers, et mets ce que tu as fait à côté de ce que tu comptais faire. Tout marche sans compte intervals.icu. Si tu en as un, le plan peut aussi être tenu à jour avec lui. C'est un choix que tu fais plus tard, et il est couvert à la fin.

## Ta première semaine

Ouvre l'onglet Fitness et va sur la page Calendrier. La carte **{{label weekPlan.title}}** est la semaine. Touche **{{label weekPlan.add}}** sur un jour, disons mardi, et tape ce que tu prévois, comme « Course facile, 45 minutes ». Ça suffit. Le sport, la durée et le reste attendent sous **{{label weekPlan.more}}** pour quand tu en as envie.

{{walk fitness-plan}}

L'écran **{{label plan.title}}** est la même semaine en grand. Les deux façons d'y aller, les trois chiffres en haut et ce que veut dire chaque ligne sont sur [l'écran Plan](../the-plan-screen/).

## Une semaine normale

La plupart des semaines sont la précédente avec des changements. **{{label weekPlan.copy}}** reprend les lignes d'une semaine passée, ou ce que tu y as vraiment fait. Garde le doigt sur une entrée pour la déplacer à demain, à la semaine suivante ou à n'importe quel jour. Sous **{{label weekPlan.more}}**, **{{label weekPlan.repeats}}** transforme une course à pied ou une nage en série qui revient chaque semaine ou toutes les deux semaines.

Les absences ont leur propre sorte d'entrée, avec un premier jour et un dernier jour, ou sans dernier jour tant qu'elles durent. Une semaine peut aussi contenir une note et des objectifs de temps, de distance ou de charge. Un objectif est un chiffre que tu as écrit. Veloq ne calcule rien pour lui et ne remplit rien.

## Revenir en arrière, et voir plus loin

N'importe quelle semaine s'ouvre, passée ou à venir, sans limite d'années. Navigue avec **{{label weekPlan.previousWeek}}** et **{{label weekPlan.nextWeek}}**, ou ouvre **{{label plan.weeks.switchWeeks}}** pour voir les semaines en liste. Une semaine du mois dernier ou d'il y a des années ne coûte pas plus à ouvrir que celle-ci.

Dans les semaines, **{{label plan.weeks.select}}** coche des semaines à **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** ou garder comme plan.

## Une course et les semaines qui y mènent

**{{label weekPlan.addRace}}** met une course sur un jour, avec une lettre pour son importance. Touche-la pour sa propre fiche, qui compte les jours restants. **{{label plan.race.weeksBefore}}** ouvre les semaines avec la course au pied, pour que la préparation soit au-dessus.

## Séances et plans enregistrés

**{{label planLibrary.title}}**, dans le menu en haut de l'écran Plan, garde les séances que tu réutilises, comme une série de natation ou une séance jambes, et les plans. Un plan est une suite de semaines sans dates. **{{label planLibrary.beginPlan}}** en démarre un un lundi, ou le termine sur une course déjà dans ton plan, pour qu'une préparation de huit semaines se termine la semaine de la course. Utiliser un plan ne fait qu'ajouter. Il ne change jamais une semaine que tu as déjà écrite.

**{{label planLibrary.addFromFile}}** lit un fichier de séance FIT, ZWO, MRC ou ERG et le montre avant que rien soit écrit.

## Envoyer le plan ailleurs

**{{label plan.share.title}}**, dans le menu en haut, écrit les jours que tu choisis dans un fichier de calendrier ou un tableur. Les entrées sans jour ne vont que dans le tableur.

## Attribuer ce que tu as fait

Veloq ne choisit jamais l'activité d'une entrée. Une activité répond à une entrée seulement quand tu le dis, ou quand tu as démarré l'enregistrement depuis cette entrée. Rien n'est rattaché par le jour ou le sport seuls.

Tu peux le dire à quatre endroits :

- Depuis une entrée : ouvre son jour et choisis **{{label weekPlan.chooseActivity}}**.
- Depuis une activité : son menu a **{{label weekPlan.planRow}}**, où tu l'ajoutes à une entrée, changes son entrée ou démarres une nouvelle entrée à partir d'elle.
- Après un enregistrement : la revue a une ligne **{{label recording.plan.row}}**.
- Plusieurs d'un coup : **{{label weekPlan.assignTitle}}**, dans le menu en haut de l'écran Plan, liste les séances et courses passées auxquelles rien ne répond. Quand une activité du même sport a été faite ce jour-là, la ligne la nomme, mais chaque case démarre vide. Coche ce qui est juste et appuie sur **{{label weekPlan.assignButton}}**. Le lot est un seul changement avec un seul Annuler.

Une entrée passée à laquelle rien ne répond affiche un tiret sous fait. Elle n'est jamais dite manquée.

## Le rappel du matin

Sur la page **{{label planReminder.pageTitle}}** des Réglages, **{{label planReminder.switch}}** est désactivé jusqu'à ce que tu l'actives. Une fois activé, il nomme les séances et les courses prévues pour la journée. Un jour sans rien de prévu n'a pas de rappel.

Le téléphone garde les rappels des 14 prochains jours. Si tu n'ouvres pas Veloq pendant 14 jours, ils s'arrêtent jusqu'à ce que tu le rouvres. La page le dit sous l'interrupteur. Les rappels passent par un seul canal, **{{label planReminder.channelName}}**, donc son son et son réglage d'écran verrouillé sont à toi de changer dans les réglages du téléphone.

{{walk settings-plan-exchange}}

## Sur l'écran d'accueil

Le widget Plan montre aujourd'hui, et sur un widget moyen les deux jours suivants. Touche une ligne et Plan s'ouvre sur ce jour. Son installation est sur [widgets et raccourcis](../../recording/widgets-and-shortcuts/).

## Avec intervals.icu

Avec un compte intervals.icu, les séances de ton calendrier se dessinent dans la même semaine que les tiennes. Tu peux en déplacer ou en changer une dans Veloq seul. Tenir tes propres entrées à jour avec intervals.icu est un interrupteur sur la page **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, désactivé jusqu'à ce que tu l'actives. Les deux sont sur [l'écran Plan](../the-plan-screen/) et [échanger les plans](../../sources/exchanging-plans/).

Sans compte, le plan est exactement le même, sauf qu'il n'y a pas de séances reçues à dessiner.
