---
title: Lire une section
description: Ce que veulent dire les temps de la page d'une section, et pourquoi certains sont signalés comme des estimations.
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

La page d'une section est la liste de chaque fois que tu l'as traversée, mise en ordre.

## Comment un temps est pris

Veloq trace une ligne en travers de la route au début de la section et une autre à la fin. Ton temps est la durée que tu as mis entre les deux. Peu importe où ton appareil a enregistré un point, car le franchissement est calculé entre les deux points de part et d'autre de la ligne. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Si tu as commencé à enregistrer quelques mètres trop tard ou arrêté quelques mètres trop tôt, Veloq ajoute le terrain manquant à la vitesse que tu avais à ce bout. Quand il a dû ajouter {{fact sections.estimatedFromMetres}} mètres ou plus, le temps est marqué **{{label sections.estimated}}** dans la liste des tours. Moins que cela se perd dans le bruit d'un franchissement, et le temps reste normal.

{{gallery section-lap-list estimated-lap}}

Une activité qui ne s'est jamais assez approchée d'une porte n'a pas de temps. Elle compte quand même comme un passage, mais elle n'est pas classée.

## Où elle commence et où elle s'arrête

Quand beaucoup de tes activités commencent ou s'arrêtent à une extrémité de la section, la page le dit : combien des activités sur ce tronçon y commencent ou s'y arrêtent, et combien continuent, avec la section au-delà à un toucher. Une section ne se termine à un tel endroit que tant que assez de circulation s'arrête là, donc une ligne plus longue peut suivre une fois que davantage de circulation continue. [Comment les sections sont trouvées](../advanced/how-sections-are-found/) explique la règle. Une extrémité sans raison enregistrée n'affiche aucune ligne, comme une section que tu as nommée, épinglée ou dessinée à la main, jusqu'à ce qu'une détection ultérieure en ait gardé une.

## Meilleurs efforts

La page liste les {{fact sections.bestEfforts}} efforts les plus rapides pour chaque sens. Parcourir une section dans l'autre sens est une liste à part, parce que monter et descendre ne sont pas la même côte.

{{walk section-best-efforts}}

## La tendance

La tendance dit comment les derniers efforts se comparent aux précédents. Avec six efforts ou plus, elle oppose la médiane des trois derniers à la médiane des trois d'avant. Avec trois à cinq, elle oppose le dernier au premier. Avec moins de trois, elle ne dit rien, car deux points ne font pas une tendance. <!-- figure: the sentence counts efforts, not a constant -->

La page lit les efforts de la période choisie, et la phrase nomme le mois du plus ancien effort comparé, comme « back to December 2025 ». La carte de la section dans Insights remonte de la même façon mais s'arrête à {{fact routes.trendReachDays}} jours avant le dernier effort, si bien qu'une section beaucoup roulée il y a des années et une seule fois ce mois-ci n'est pas déclarée plus rapide sur la foi de ces années.

## Petits retracés

De temps en temps le détecteur retrace la ligne d'une section et le terrain bouge à peine. L'historique ne liste pas chacun de ces retracés. Il en replie une série en une seule ligne atténuée qui donne les dates couvertes, compte les retracés et dit que le terrain est le même. Il ne raconte que les retracés qui ont déplacé le terrain ou une extrémité.

## Confiance

Chaque section porte un score de confiance fondé sur le nombre d'autres activités qui se trouvent sur sa ligne, et sur leur proximité. Plus d'activités sur la ligne, et plus près d'elle, font monter le score.
