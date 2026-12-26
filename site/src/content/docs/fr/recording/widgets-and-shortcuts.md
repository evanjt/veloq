---
title: Widgets et raccourcis
description: Les widgets d'écran d'accueil, leur fraîcheur, et les façons d'ouvrir Veloq prêt à enregistrer depuis l'extérieur de l'app.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq a cinq widgets d'écran d'accueil et quelques façons d'ouvrir l'app prête à enregistrer. Tout reste sur le téléphone, rien n'est envoyé à un serveur.

## Les widgets

- **Résumé** : un chiffre en titre, son évolution sur les jours du graphique, et un graphique du seul titre avec ses deux limites imprimées. Les tailles plus grandes ajoutent la forme, tes chiffres d'appoint et un bouton d'enregistrement. Voir plus bas.
- **Dernière activité** : la dernière activité, comment elle se situe sur son parcours, et les éventuels records.
- **Analyses** : tes principales analyses, et tu choisis lesquelles.
- **Musculation** : un schéma du corps sur les trente derniers jours.
- **Plan** : ce qui est planifié aujourd'hui, et sur un widget moyen les deux jours suivants aussi. Voir plus bas.

Sur Android chaque widget se redimensionne, et Résumé et Analyses ont un écran de réglage où tu choisis jusqu'à quatre chiffres d'appoint. L'écran de réglage de Résumé a aussi le choix de la ligne de fatigue. Sur iPhone les widgets restent sur l'écran d'accueil, pas sur l'écran verrouillé. Choisir les chiffres, ou les types d'analyse, demande iOS 17, et un iPhone plus ancien affiche un ensemble fixe.

### Ce que montre Résumé

Chaque taille se lit dans le même ordre : le nom, un grand nombre, son évolution en mots, puis le graphique.

- **Petit** : le titre et son évolution, par exemple « +6 » au-dessus de « 30 days », puis un graphique du titre. Quand la place suffit, la forme et sa zone se placent à côté du titre.
- **Moyen** : le titre, son évolution et son graphique à gauche. À droite, le nombre de fatigue, la forme avec sa zone, et tes chiffres d'appoint. Les cases basses et les gros textes suppriment d'abord les derniers chiffres.
- **Grand** : pareil, avec six semaines de forme sur ses zones. À partir de 300 dp de haut, la fatigue reçoit aussi un graphique sous le titre.

L'évolution couvre les jours que le graphique montre, et la légende dit combien. Avec moins d'historique, elle indique le vrai nombre de jours.

Le graphique dessine le titre seul. La ligne de fatigue est désactivée par défaut, donc elle ne partage plus le graphique. Pour l'activer, utilise **Show fatigue line** dans les réglages de la carte de résumé dans l'app, ou le choix de l'écran de réglage du widget lui-même sur Android et de son écran de modification sur iPhone. La fatigue a alors son propre graphique, avec son nom, son nombre et ses limites. Sur un widget petit ou moyen, elle prend la place des derniers chiffres d'appoint. Quand la case est trop petite pour les deux, la fatigue reste un nombre.

Sans source de forme, le widget commence par le temps de la semaine, puis les activités et le poids de la semaine, et ne dessine aucun graphique. Le choix du titre sur l'écran de réglage du widget liste la semaine à côté de la forme, de la fraîcheur et de la VFC, et un widget réglé sur l'un d'eux le garde.

L'échelle du graphique ne commence pas à zéro. Elle va de la valeur la plus basse à la plus haute des jours affichés, arrondies vers l'extérieur, et n'est jamais plus étroite que 10 points. Les deux limites sont imprimées, et il n'y a pas de remplissage sous la ligne. Un mois stable peut donc paraître abrupt, alors lis les limites et l'évolution en mots. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Les widgets se rafraîchissent après chaque synchronisation. Android les rafraîchit aussi toutes les six heures quand il a du réseau et de la batterie à revendre, et là où tu as activé la vérification Garmin en arrière-plan, elle passe en premier dans la même opération. Un iPhone recharge environ toutes les quatre heures, mais c'est iOS qui décide quand. Passé un jour sans rafraîchissement, la ligne d'âge devient ambre sur les deux. Déconnecté ou dans la démo, un widget affiche des chiffres d'exemple marqués comme démo.

### Ce que montre Plan

Plan est ta semaine sur l'écran d'accueil, sans le défilement. Le petit montre la première entrée d'aujourd'hui, avec le compte de tout ce qui est aussi planifié ce jour-là. Le moyen montre aujourd'hui, demain et après-demain, une ligne chacun. Un jour sans rien le dit, et les lignes gardent leur place dans les deux cas.

Le widget garde la semaine à venir sur le téléphone et choisit aujourd'hui d'après la date du téléphone lui-même, donc il passe au jour suivant à minuit sans ouvrir Veloq. Touche une ligne et Plan s'ouvre sur ce jour.

Les courses, les séances et ton propre temps libre s'affichent. Les notes n'y sont pas, ni une marque de maladie ou de blessure envoyée par une source connectée, puisque n'importe qui peut jeter un œil à un écran d'accueil. Sans rien de planifié dans la semaine à venir, ou quand Veloq n'a pas encore écrit le plan, le widget te demande d'ouvrir Veloq. Se déconnecter ou supprimer la bibliothèque l'efface.

## Démarrer l'enregistrement depuis l'extérieur

Chacun de ces accès ouvre Veloq sur l'écran d'enregistrement avec le sport choisi. Tu appuies encore sur démarrer. C'est voulu, pour qu'un appui dans une poche n'enregistre rien.

| | Android | iPhone |
|---|---|---|
| Appui long sur l'icône de l'app | Trois sports récents | Trois sports récents |
| Tuile Réglages rapides | Oui | Non |
| Centre de contrôle, écran verrouillé, bouton Action | Non | iOS 18 et suivants |
| Siri, Spotlight, Raccourcis | Non | « Start an activity on Veloq », ou un sport récent |
| Bouton du widget | Résumé, moyen et plus | Résumé, moyen et grand |

## Hors de l'app pendant que tu enregistres

Un enregistrement Android a une notification avec le chrono, la distance, la vitesse moyenne et un tracé du parcours, et des boutons pour pause, tour et terminer. Un iPhone a une Live Activity et la Dynamic Island avec le chrono, la distance, la vitesse et le tracé, et un bouton pause à partir d'iOS 17. Un iPad n'a pas de Live Activities. [Notifications](../notifications/) liste ce que Veloq publie d'autre.
