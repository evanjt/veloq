---
title: L'onglet Insights
description: Ce que sont les cartes d'Insights, pourquoi celles-ci et pas d'autres, et que faire quand l'une d'elles te surprend.
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** est une courte liste de choses utiles à savoir sur ton entraînement cette semaine. Ce n'est pas un fil d'actualité. Il y a peu de cartes, et chacune dit ce qu'elle a vu et montre son calcul.

{{walk tab-insights}}

Tout y est calculé par des règles fixes, sur ton propre téléphone. Aucun modèle ne devine à ta place et aucun serveur ne te surveille. Une règle se déclenche ou ne se déclenche pas.

## En haut

Le haut de la liste montre ta séance prévue pour aujourd'hui, ou pour demain quand il n'y en a pas aujourd'hui, et les lignes de ton propre plan pour la journée. Sous la séance, il compte aussi les records de sections établis cette semaine. Ta fraîcheur et sa zone sont sur la page Fitness et dans le fil. Un petit badge **{{label insights.beta}}** dans le coin reste sur l'onglet, parce que les cartes sont encore en cours de réglage.

## Les cartes

Tu en verras certaines, selon ce que tu as fait :

- **Un record de section :** un nouveau meilleur temps sur une section que tu as parcourue à vélo ou à pied au moins trois fois. La ligne dit sur combien d'efforts c'est le plus rapide, et nomme le mois et l'année du record battu quand il datait de plus d'un an. Un record d'itinéraire demande aussi trois tentatives.
- **Fréquence cardiaque à allure égale :** sur une section que tu fais souvent, si ta fréquence cardiaque pour le même effort a bougé, d'après tes dernières activités là-bas comparées aux précédentes. La carte dit quelles activités elle a comparées. Il lui faut une bonne série d'activités avant de dire dans quel sens, et elle ne dit rien quand le changement est petit.
- **La forme a progressé depuis ton record :** un record établi il y a un moment, un jour où tu étais moins en forme qu'aujourd'hui.
- **Un jalon de forme :** ta FTP estimée, ou ta vitesse critique, a assez bougé pour être mentionnée, par rapport à une mesure d'il y a 30 à 112 jours. La carte est datée du jour où la mesure a franchi son seuil et disparaît après 28 jours.
- **VFC :** comment cette semaine se place par rapport à la dernière. Dès qu'il y a assez de mesures dans la semaine, cette carte donne toujours une réponse, et « pas de changement net » en est une honnête.
- **Cette semaine contre la dernière :** quand l'écart est assez grand pour compter.
- **Une tendance de section ou une carte d'itinéraire :** tu vas plus vite ou plus lentement sur un tronçon où tu reviens souvent.
- **Une section modifiée :** la détection a retaillé, scindé, fusionné, dissous ou remplacé une de tes sections ces deux dernières semaines, ou une route a été fusionnée dans une autre ou dissoute. La carte dit ce qui a bougé et, quand elle le sait, pourquoi, et ouvre cette entrée dans l'historique. Les retailles minimes et les premières détections n'y figurent pas.
- **Équilibre et progression en musculation :** voir [Musculation et carte musculaire](../strength-and-the-muscle-map/).

## Pourquoi celles-ci

Toutes les cartes qui se déclenchent ne sont pas montrées. Chacune reçoit une note selon sa fraîcheur, le nombre d'efforts qui la soutiennent, le fait qu'elle nomme un chiffre, un lieu et une date, et qu'elle te compare à toi-même. Les meilleures l'emportent, et aucun type ne remplit toute la liste. Un jour sans rien à dire montre peu de cartes. C'est voulu.

Touche une carte pour voir le chiffre, son historique et les données qui l'appuient. **{{label insights.howCalculated}}** montre la méthode, et une carte de section montre aussi ses critères de classement, comme **{{label insights.ranking.recency.label}}** et **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** dans l'en-tête explique l'onglet où tu te trouves.

## Quatre sous-onglets

**{{label insights.title}}** partage l'onglet avec **{{label insights.strength}}** (dès que ta bibliothèque contient de la musculation), **{{label trainingScreen.routes}}** et **{{label trainingScreen.sections}}** (tant que la reconnaissance d'itinéraires est activée).

[Comment les insights sont choisis](../advanced/how-insights-are-chosen/) donne le calcul des notes.
