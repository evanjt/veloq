---
title: Comment les insights sont choisis
description: Ce qui fait apparaître une carte dans Insights, comment les cartes sont classées entre elles, et pourquoi certaines sont écartées.
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights est une liste courte. Veloq parcourt ta bibliothèque à la recherche de choses qui valent d'être dites, écarte celles qui sont périmées ou mal étayées, classe le reste, et montre les meilleures. Tout cela, ce sont des règles dans le moteur de l'appli, appliquées à tes propres données. Aucun modèle n'est en jeu et rien ne quitte le téléphone.

{{diagram insight-is-chosen}}

## Les filtres

Une carte doit passer deux contrôles avant d'être notée.

**Assez récente.** L'événement derrière une carte doit s'être produit récemment. La fenêtre d'une carte est de {{fact insights.asked.activeWindowDays}} jours, sauf si elle a la sienne :

| Carte                         | Fenêtre                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Un record récent de section   | Les {{fact insights.recentPrWindowDays}} derniers jours                                  |
| Une section qui a changé      | Les {{fact insights.sectionChangeWindowDays}} derniers jours                             |
| Une semaine contre la dernière | Cette semaine                                                                           |
| Un record que tu pourrais battre | La forme physique a franchi le gain dans les {{fact insights.staleCrossingWindowDays}} derniers jours |

Un record que tu pourrais battre est proposé quand ta forme physique vient de monter de {{fact insights.staleMinGainPercent}} % au-dessus de son niveau le jour où tu as établi le record, sans en être aussi loin il y a {{fact insights.staleCrossingWindowDays}} jours. Le record a au plus {{fact insights.staleRecordMaxAgeDays}} jours, la section a été faite pour la dernière fois il y a au moins {{fact insights.staleThresholdDays}} jours, et la dernière valeur d'eFTP ou de vitesse critique date de moins de {{fact insights.staleCrossingWindowDays}} jours. Une forme physique qui s'est installée au-dessus d'un vieux record depuis longtemps n'est pas proposée.

**Assez répétée.** Une tendance a besoin d'assez d'efforts derrière elle pour en être une. Une tendance de fréquence cardiaque à allure égale prend un effort de chaque activité sur une section, et compare tes {{fact insights.efficiencyRecentBlock}} dernières activités sur celle-ci à jusqu'à {{fact insights.efficiencyBaselineBlock}} activités précédentes, aucune de plus de {{fact insights.efficiencyOldestDays}} jours. Il faut {{fact insights.efficiencyComparisonActivities}} activités avant qu'elle donne une direction, et avec moins d'activités que les deux blocs n'en contiennent, les blocs sont plus petits. La page d'une section dessine à la place la plage que tu choisis. Un record que tu pourrais battre demande au moins {{fact insights.staleMinTraversals}} passages passés, et un record récent de section au moins {{fact insights.recentPrMinOutings}} sorties sur la section.

## Le score

Chaque carte qui passe est notée. Les termes s'additionnent, et le plus grand est la priorité propre de la carte :

| Terme                  | Ce qu'il donne                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Priorité               | {{fact insights.priorityStep}} pour chaque cran où la priorité de la carte est sous six, donc la plus haute priorité marque le plus |
| Confiance              | Jusqu'à {{fact insights.confidenceWeight}}, en proportion des efforts derrière la carte                                         |
| Type de carte          | Une base selon le type, plus haute pour un record de section et une tendance de fréquence cardiaque, plus basse pour une semaine contre la dernière |
| Précision              | Davantage quand la carte nomme un nombre, un lieu et une date autre que maintenant, quelle que soit la langue de lecture |
| Contre toi-même        | {{fact insights.temporalSelfBonus}} pour une carte qui te compare à ton propre passé                                            |
| Signal                 | Le plus quand le mouvement se situe entre la moitié de l'écart type et deux fois l'écart type de ta propre dispersion, moins au-delà, rien en dessous |
| Pertinence de la section | Jusqu'à {{fact insights.rankingWeight}}, pour une carte sur une section que le moteur juge haut                              |

La confiance est le nombre d'efforts divisé par le nombre auquel ce type de carte est aussi sûr qu'il peut l'être, plafonné à un. Ce nombre dépend du type de carte, donc une tendance sur deux efforts se classe sous la même tendance sur dix. Une carte sans efforts à compter, comme une section redécoupée, ne reçoit aucune confiance et se classe sur sa priorité et son type.

### La pertinence d'une section

La pertinence d'une section mélange quatre choses. La fraîcheur pèse le plus : elle décroît avec les jours depuis la dernière sortie sur la section, avec une constante de temps d'environ six mois. L'amélioration vient ensuite, la médiane de tes trois derniers efforts contre les trois d'avant, sans compter aucun effort de plus de {{fact routes.trendReachDays}} jours plus ancien que le dernier, et la feuille nomme le mois où remonte la comparaison. L'inhabituel est l'écart entre ton dernier effort et ton ordinaire, et l'engagement est la fréquence à laquelle tu fais la section par rapport à ta section la plus roulée. La feuille d'une carte de section les liste sous **{{label insights.ranking.title}}** : {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} et {{label insights.ranking.engagement.label}}.

## Ce qui est gardé

La liste garde au plus {{fact insights.maxTotal}} cartes. Pas plus de {{fact insights.maxPerCategory}} d'un même type sont gardées, avec une place pour un troisième record de section. Au plus {{fact insights.sectionStories}} histoires de section apparaissent en tout, et une histoire sur une section qu'un record récent ou une histoire plus forte couvre déjà est écartée. Si un type a un recul dans ses places et une amélioration qui attend dehors, l'amélioration prend la place du recul.

## Voir ce qui a été écarté

Après chaque synchronisation, Veloq enregistre les cartes que la liste a montrées et celles qu'elle a écartées, avec la règle qui a écarté chacune. Une carte écartée apparaît dans **{{label backgroundJobs.log.title}}** avec la règle à côté. Les cartes montrées sont listées une fois que tu actives les entrées discrètes. Une sauvegarde porte ces lignes et la déconnexion les efface.

## Quand une carte apparaît

Certains déclencheurs sont de simples seuils :

- Jalon de forme physique : ta FTP estimée monte de {{fact insights.ftpRiseWatts}} watts ou baisse de {{fact insights.ftpFallWatts}} par rapport à une valeur d'il y a 30 à 112 jours. La carte est datée du jour où la valeur a franchi son seuil et disparaît après 28 jours. Pour la course et la natation, tout gain au-delà de la marge d'allure compte, ou une perte de {{fact insights.paceFallPercent}} pour cent.
- Record de section : un nouveau meilleur temps sur une section. La ligne dit sur combien d'efforts c'est le plus rapide, et nomme le mois et l'année du record battu quand il datait de plus d'un an. Un record d'itinéraire demande trois tentatives.
- Semaine contre la dernière : la variation atteint {{fact insights.volumeChangePercent}} pour cent.
- Tendance de fréquence cardiaque : demande une variation de plus de {{fact insights.efficiencyMargins}} fois son intervalle à 95 pour cent, de plus de {{fact insights.efficiencyChangePercent}} pour cent de ta fréquence cardiaque moyenne, et d'au moins {{fact insights.efficiencyMinHrChangeBpm}} bpm une fois arrondie. Elle ne compte comme nouvelle que si une activité a atterri sur la section dans les {{fact insights.efficiencyNewClaimDays}} derniers jours et que la même variation n'y était pas déjà {{fact insights.efficiencyNewClaimDays}} jours plus tôt. Les tendances de fréquence cardiaque sont ordonnées par la force de leurs preuves, quel que soit leur sens.
- Variabilité de la fréquence cardiaque : lue sur les {{fact insights.hrvWindowDays}} derniers jours, et elle dit toujours quelque chose, y compris qu'il n'y a pas de variation nette.
- Musculation : un mois avec au moins {{fact insights.strengthMinSets}} séries pondérées. [Chiffres de musculation](../strength-figures/) dit comment un équilibre ou une progression se lit.

La feuille de toute carte a **{{label insights.howCalculated}}**, qui donne la méthode derrière cette carte.

{{walk insight-sheet}}
