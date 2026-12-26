---
title: Quand une section ou un itinéraire change
description: Pourquoi une ligne bouge, se divise, fusionne ou disparaît, pourquoi cela peut prendre quelques activités, et comment lire ce qui a changé.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Tes sections ne sont pas tracées une fois pour toutes. Chaque nouvelle activité est une preuve de plus, et de temps en temps la preuve dit qu'une ligne a été tracée un peu de travers. Veloq la retrace et note pourquoi.

## Ce qui fait changer une section

- **Une ligne bouge.** De nouvelles activités passent un peu à côté de l'ancienne ligne, donc la ligne est retracée sur elles. La section reste la même section, sur un terrain légèrement différent.
- **Une section se divise.** Un découpage plus long n'est un retracé que tant qu'il garde les activités de la section. Quand il en laisserait de côté plus de {{fact sections.splitShedPercent}} pour cent, c'est un autre terrain, et il se détache en section à part.
- **Deux sections fusionnent.** Deux lignes se révèlent être un seul bout de terrain. L'une prend le relais et l'autre se retire en elle. Une section beaucoup plus courte ne prend jamais le terrain d'une section beaucoup plus longue.
- **Une section disparaît.** Le terrain n'est plus trouvé, donc la section est dissoute.

Tu peux aussi changer une section toi-même, et ça va aussi dans son historique. [Corriger une section](../fixing-a-section/) couvre ces changements.

## Pourquoi il faut plusieurs activités

Une activité bizarre ne devrait pas retracer tes sections. Une ligne qui se décale jusqu'à {{fact sections.sidewaysWaitMetres}} mètres sur le côté, avec des extrémités qui bougent de moins de {{fact sections.endWaitMetres}} mètres, est retracée tout de suite. Tout ce qui est plus grand attend que {{fact sections.changeConfirmations}} activités de suite le demandent. Une section qui n'est plus trouvée n'est dissoute qu'après la même série.

Un changement apparaît donc quelques activités après son premier signe. Synchronise une bibliothèque d'un coup et elle finit sur les mêmes lignes qu'une bibliothèque synchronisée activité par activité.

## Où un changement apparaît

Ouvre une activité et touche l'onglet **{{label activityDetail.tabs.sections}}**. Une section dont la ligne a changé autour de cette activité le dit en une ligne sous sa rangée. Une section sans rangée sur l'activité liste son changement dans la carte **{{label sectionHistory.changesTitle}}** sous la liste.

Touche un changement pour ouvrir l'**{{label sectionHistory.title}}** de la section. L'entrée d'où tu viens est marquée, et la page défile jusqu'à elle. Tu atteins la même page depuis le menu d'une section.

{{walk activity-section-change}}

Une activité était là au moment d'un changement. Elle ne l'a pas causé, donc la ligne dit ce qui est arrivé à la section et non qui l'a fait.

## Lire l'avant et l'après, et épingler une ligne

Chaque entrée dit ce qui a changé et, quand elle le peut, pourquoi : les extrémités sont maintenant là où la plupart de tes activités font demi-tour, ou un bout a été retiré parce que peu d'activités le couvrent. En dessous sont listées les activités venues après le changement.

Une entrée de nouveau découpage a un bouton **{{label sectionHistory.beforeAndAfter}}**. Il dessine l'ancienne ligne et la nouvelle seules sur la carte, pour que tu voies où elles se séparent. Une entrée avec une seule ligne a **{{label sectionHistory.showOnMap}}** à la place.

Un nouveau découpage peut déplacer le record. Quand l'ancien meilleur temps a été établi sur une autre étendue, le record est recalculé pour le début et la fin actuels de la section, et l'entrée le dit. Les séries de petits retracés qui n'ont rien déplacé sont repliées en une seule ligne atténuée, comme le décrit [Lire une section](../reading-a-section/).

**Ce que tient une épingle.** L'historique garde des versions enregistrées de la ligne. **{{label sectionHistory.revert}}** en remet une et demande d'abord. La section est alors épinglée sur cette ligne, et la détection l'y laisse jusqu'à ce que tu touches **{{label sectionHistory.unpin}}**. Le désépinglage est noté dans l'historique aussi, et la détection retrace la ligne à partir de là.

{{walk section-history}}

## Où vont les sections qui disparaissent

Une section qui a fusionné ou a été dissoute n'est pas supprimée. Sa page s'ouvre sur son historique, qui dit ce qu'elle est devenue. Une section fusionnée renvoie vers celle qui l'a reprise, et une section avec une ligne enregistrée peut être restaurée. Quand le terrain se reforme dans les {{fact sections.returnArrivals}} arrivées qui suivent le départ d'une section, il revient comme cette même section, avec son nom et son historique.

Les sections qu'une mise à jour de l'app a remplacées sont gardées aussi. Elles sont listées sous **{{label sectionHistory.seeRetired}}**, dans les réglages des itinéraires et sections, et en restaurer une la remet comme elle était.

{{walk settings-routes-and-sections}}

## Itinéraires

Un itinéraire est un groupe d'activités entières, donc ses changements portent sur qui en fait partie. Son historique dit quand une activité l'a rejoint ou quitté, quand l'itinéraire en a absorbé un autre ou a fusionné dans un autre, quand un itinéraire s'en est détaché, quand son activité de référence a changé et quand il a été dissous. Une activité qui rejoint montre à quel point elle correspondait. [Comment les itinéraires sont appariés](../advanced/how-routes-are-matched/) donne la règle.

Un itinéraire fusionné garde son historique, et sa page renvoie vers l'itinéraire qui l'a absorbé. Ouvre l'historique d'un itinéraire depuis sa page, comme pour une section.
