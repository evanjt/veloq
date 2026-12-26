---
title: Le fil
description: La liste des activités sur le premier onglet, la carte qui la coiffe, et ce que porte chaque carte.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

L'onglet **{{label navigation.feed}}** est celui où Veloq s'ouvre. Les plus récentes d'abord, aussi loin que remonte ta synchronisation.

{{walk tab-feed}}

## La liste

Fais défiler et les activités plus anciennes se chargent. Tire vers le bas et Veloq synchronise. Le bouton d'enregistrement s'efface quand tu descends et revient quand tu remontes.

## La carte récapitulative

Tout en haut se trouve une carte avec un chiffre principal et une ligne que tu peux suivre du doigt. Le petit bouton en haut à droite indique la période, 1W, 1M, 3M, 6M ou 1Y. Touche-le pour passer à la suivante, et 1Y revient à 1W. Elle s'ouvre sur 1M. Sous la ligne de la carte, il y a jusqu'à quatre chiffres plus petits. Touches-en un et son graphique s'ouvre. Les chiffres affichés, c'est toi qui les choisis dans **{{label settings.summaryCard}}**, sous Réglages. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Si aucune de tes sources ne fournit la variabilité de la fréquence cardiaque, la fréquence cardiaque au repos ou le poids, ces chiffres sont omis plutôt qu'affichés vides.

Une bibliothèque sans source de forme n'a rien à tracer. La carte met alors en tête le temps de la semaine, en heures et minutes, avec le nombre d'activités de la semaine et ton poids à côté, sans courbe. Une semaine sans activité affiche 0 min. Sans forme et avec une bibliothèque vide, la carte est masquée. Si tu choisis ton propre chiffre principal dans **{{label settings.summaryCard}}**, ton choix prévaut.

## Une carte

Chaque activité est une carte :

- une image du tracé, ou rien quand il n'y a pas de GPS, et une carte plus petite à la place ;
- le sport, le nom et la date, et le nom de la source quand elle ne vient pas d'intervals.icu ;
- la distance, le temps en mouvement et le dénivelé. Un chiffre à zéro est omis ;
- une barre du temps passé dans chaque zone, sept au plus, selon la puissance quand le sport en a et la fréquence cardiaque sinon ;
- l’allure moyenne en premier pour une course, une marche, une randonnée ou une nage, puis la charge, la fréquence cardiaque moyenne et la puissance moyenne.

Deux pastilles peuvent figurer sur une carte. L'une dit que tu as établi un record sur un itinéraire, ou de combien tu étais derrière ton meilleur. L'autre dit qu'une section de l'activité est un record ou une amélioration. Touche l'une ou l'autre pour ouvrir cette partie de l'activité.

Une séance de musculation reçoit une carte des muscles sollicités à la place d'une carte géographique. Un téléchargement qui a échoué le dit sur la carte, avec un bouton pour réessayer.

## Garder le doigt sur une carte

Garder le doigt sur une carte ouvre un menu : voir les détails, partager, modifier les statistiques de la carte, choisir un style de carte pour cette seule activité, activer le relief en 3D, et tout remettre par défaut. Partager n'est là que lorsqu'intervals.icu a nommé l'activité, et ce qui est partagé, c'est le lien de cette page.

## Le premier lancement

Quand la bibliothèque est vide, le fil dit ce qu'il attend : le premier téléchargement, une connexion, une synchronisation en pause, ou qu'il n'y a encore rien. Chacun de ces cas a un bouton pour l'étape suivante.

## Ce que le fil n'a pas

Il n'y a pas de calendrier sur le fil. L'entraînement prévu aujourd'hui est sur la première page d'Insights, et le calendrier de l'année est dans Fitness. Il n'y a pas non plus de ligne de totaux, seulement un décompte pendant que tu filtres. Voir [retrouver une activité](../finding-an-activity/).
