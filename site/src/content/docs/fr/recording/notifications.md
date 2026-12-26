---
title: Notifications
description: Les messages que Veloq peut envoyer, comment les activer, et lesquels n'ont besoin d'aucun serveur.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq publie quelques sortes de notifications. La plupart peuvent rester désactivées, et plusieurs n'ont besoin de rien de notre part.

## Activer les notifications d'activité

Ouvre **{{label navigation.settings}}**, puis **{{label notifications.settings.title}}** sous **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Choisis **{{label notifications.settings.enable}}**. Avec une source qui pousse des notifications, l'avis de confidentialité vient d'abord et le téléphone demande ensuite sa propre autorisation. Six autres interrupteurs, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** et **{{label notifications.settings.strengthSession}}**, choisissent quelles trouvailles méritent un message. Un type désactivé retombe sur l'entrée d'activité simple.

« Plus rapide » et « plus lent » que d'habitude comparent l'activité aux trois efforts qui la précèdent sur le même parcours ou la même section, dans le même sens. Un effort plus ancien de plus de {{fact routes.trendReachDays}} jours que l'activité n'est pas compté : après une longue pause, il reste moins de trois efforts à comparer et aucun message de ce genre n'est envoyé.

Les notifications demandent une connexion intervals.icu faite avec OAuth, ou une connexion Garmin. Une clé d'API personnelle, une bibliothèque de fichiers seuls et la démo n'en ont pas, et l'écran te dit laquelle s'applique à toi.

## Celles qui n'ont pas d'interrupteur

Elles n'ont besoin que de l'autorisation du téléphone, et aucun serveur n'intervient :

- **Enregistrement en cours.** La notification Android, ou la Live Activity sur iPhone, pendant que tu enregistres. Appuie dessus pour revenir à l'enregistrement. Sur Android, une activité a Pause, Tour et Terminer, et une séance de musculation a Terminer, qui l'arrête et ouvre le bilan.
- **Enregistrement interrompu.** Si Android ferme Veloq pendant une activité, une notification propose de la reprendre.
- **Repos terminé.** Dans une séance de musculation, quand un repos prend fin, avec la série suivante.
- **Prévu aujourd'hui.** Le rappel quotidien du plan, désactivé jusqu'à ce que tu l'actives sous **{{label planReminder.switch}}** sur la page **{{label planReminder.pageTitle}}**. Il nomme les séances et les courses prévues pour la journée et ne dit rien un jour vide. Le téléphone en garde les 14 prochains jours, donc si tu n'ouvres pas Veloq pendant 14 jours ils s'arrêtent jusqu'à ce que tu le fasses. Il arrive sous **{{label planReminder.channelName}}**. Plus sur [planifier ton entraînement](../../fitness/planning/).

## Ce qui est envoyé pour en fabriquer une

Pour une notification d'activité, le jeton push du téléphone, ton identifiant d'athlète et une clé fabriquée par le téléphone sont conservés sur notre serveur pour une durée limitée, et le push porte le type d'événement et les identifiants scellés sous cette clé, jamais la phrase. Les entreprises qui l'acheminent voient qu'un message a été envoyé, pas à qui il est destiné ni pour quelle activité. La phrase est construite sur le téléphone à partir de ta propre bibliothèque. [Les notifications et ce qu'elles envoient](../advanced/notification-payloads/) en donne le détail complet.
