---
title: La montre Garmin
description: Mettre l'écran Veloq sur une montre Garmin, le plan que la montre garde, suivre une séance étape par étape, et ce qu'un iPhone peut faire à la place.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Une montre Garmin peut suivre ton plan avec Veloq. L'écran Veloq est un champ de données sur les écrans d'activité propres à la montre, donc Garmin enregistre l'activité comme d'habitude. La part de Veloq, c'est le plan, les étapes et les sections à l'écran. La liaison demande un téléphone Android. Si tu as un iPhone, file à [Sur un iPhone](#on-an-iphone).

Le côté musculation de la montre, avec ses séries et son repos, est dans [Séances de musculation](../strength-workouts/). Il n'est pas répété ici.

## Ajouter l'écran

Veloq ne peut pas ajouter l'écran à la montre ni y démarrer une activité. Seule la montre le peut. Installe le champ depuis Garmin Connect. Une montre garde des écrans de données pour chaque activité, donc ajoute l'écran Veloq une fois pour chaque sport où tu le veux :

1. Sur la montre, ouvre l'activité (Musculation, Course ou Vélo) et ses réglages.
2. Choisis Écrans de données, puis ajoute un écran.
3. Règle un de ses champs sur le champ Veloq.
4. Démarre l'activité et fais défiler jusqu'à cet écran. Il affiche Veloq, puis ton plan.

Fais-le pour la musculation, puis la course, puis le vélo. Les noms des menus varient un peu d'un modèle à l'autre, alors vérifie-les dans le manuel de ta montre. Ouvre **{{label remoteLink.title}}**, puis **{{label garminWatch.title}}**, et un sport apparaît comme installé dès que son écran a dit bonjour.

{{walk settings-linked-devices}}

## Ce que la montre garde

La montre garde les séances et courses ouvertes des {{fact recording.watchPlanDays}} prochains jours, aujourd'hui compris, jusqu'à {{fact recording.watchPlanEntries}} entrées. Les entrées datées viennent d'abord et les entrées sans jour en dernier. Les notes et les absences ne partent jamais.

La montre garde sa propre date. Sans téléphone à proximité, les entrées de demain deviennent quand même celles d'aujourd'hui quand le jour change, donc la liste reste juste le matin.

Le plan ne part vers la montre qu'avec **{{label garminWatch.watchPlan.switch}}** activé. La page montre ce que la montre a confirmé, et si une version plus récente attend. Désactive l'interrupteur et la montre oublie ce qu'elle gardait.

## Suivre une entrée

Ouvre une activité sur la montre, puis son menu, et choisis **Plan**. La liste contient les entrées du sport de cette activité, celles d'aujourd'hui en premier. Choisis-en une et l'écran suit ses étapes.

- Une étape en temps tourne sur le chrono de l'activité, et une étape en distance sur la distance. Une étape sans l'un ni l'autre t'attend.
- LAP passe à l'étape suivante. Sur une étape qui attend, c'est LAP qui la termine.
- Mets l'activité en pause et le chrono de l'étape s'arrête avec elle. L'écran affiche En pause.
- Le menu peut sauter une étape, revenir d'une étape ou arrêter de suivre.

Garmin enregistre l'activité. Pas Veloq.

## Quand l'activité revient

La montre écrit l'entrée que tu as suivie dans l'activité. Quand l'activité arrive dans Veloq, elle est rattachée à cette entrée, et l'entrée se lit comme faite. Si l'entrée est introuvable, ou si deux correspondent, rien n'est rattaché et l'activité reste sans entrée. Donne-la toi-même à une entrée, comme le décrit [Séances planifiées](../planned-workouts/).

## Choisir les sections

**{{label garminWatch.sections.listTitle}}** sur la page **{{label garminWatch.title}}** liste les sections que la montre détient, chacune avec son meilleur temps. Une ligne dit quand un meilleur temps plus récent attend d'aller sur la montre. Chaque ligne a **{{label garminWatch.sections.alwaysInclude}}** et **{{label garminWatch.sections.leaveOut}}**. Une section que tu inclus toujours est envoyée en premier. Une section que tu écartes n'est jamais envoyée. Touche le choix de nouveau pour rendre la section à Veloq. Tes choix sont gardés dans une sauvegarde et effacés à la déconnexion.

## Réglages

Trois réglages sont sur la page **{{label garminWatch.title}}**, sous **{{label garminWatch.settings.title}}**. La montre affiche **{{label garminWatch.settings.waiting}}** jusqu'à ce qu'elle confirme chacun.

- **{{label garminWatch.settings.show_sections}}** active ou coupe les sections pendant les courses.
- **{{label garminWatch.settings.buzz_finish}}** fait vibrer la montre à l'arrivée.
- **{{label garminWatch.settings.buzz_rest}}** fait vibrer la montre quand un repos se termine.

Deux autres réglages sont ailleurs.

- **{{label garminWatch.watchPlan.switch}}** est sur la page **{{label garminWatch.title}}**, et envoie le plan à la montre.
- **{{label planReminder.vibrateSwitch}}** est sur la page **{{label planReminder.pageTitle}}**. Il fait vibrer la montre à chaque étape, et le téléphone aussi.

## Rester à jour

**{{label garminWatch.watchPlan.updates}}.** C'est comme ça que ça marche aujourd'hui : la montre entend le téléphone quand une activité est ouverte. Veloq ne promet pas qu'un écran de montre resté fermé soit mis à jour.

<a id="on-an-iphone"></a>

## Sur un iPhone

Le plan ne part pas vers l'écran Veloq de la montre, qui demande un téléphone Android. Avec l'échange activé, intervals.icu peut envoyer des séances à une montre qu'il prend en charge. Ça se règle sur intervals.icu. La page **{{label planReminder.pageTitle}}** le dit, et contient l'interrupteur de l'échange.

{{walk settings-plan-exchange}}
