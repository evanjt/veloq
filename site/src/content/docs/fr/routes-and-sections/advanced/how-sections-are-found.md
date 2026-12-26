---
title: Comment les sections sont trouvées
description: La règle du détecteur pour ce qu'est une section, étape par étape.
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Une seule règle définit une section : **un tronçon de couloir maximal où la composition du trafic reste presque constante.** Le reste de cette page décortique cette phrase.

{{diagram stretch-becomes-section}}

## 1. Les indices

Chaque trace est posée sur une grille de cellules d'environ {{fact sections.cellMetres}} mètres de côté. Pour chaque cellule, le détecteur note quelles traces la traversent, et si chacune passe une, deux, trois fois ou plus. Le décompte tient compte du dénivelé, donc les branches d'un lacet ne le gonflent pas.

## 2. Partition du trafic

Les cellules voisines sont reliées quand les mêmes traces les traversent, à une trace près pour absorber le tremblement du GPS, et que ces traces y passent le même nombre de fois. Deux cellules côte à côte sur une route large se relient. Une bifurcation coupe le tronçon. Un changement de fréquentation aussi : la tige d'une sucette est parcourue deux fois et sa boucle une seule, donc la tige et la boucle sont des tronçons différents.

La sensibilité de coupure est la part de trafic qu'une branche doit porter pour compter comme une bifurcation. Par défaut, elle vaut {{fact sections.divergencePercent}} pour cent.

## 3. Seules les limites visibles survivent

Une coupure entre deux tronçons ne reste que là où la branche est elle-même une section. Une coupure que personne ne verrait sur la carte arrêterait une section sans raison que tu puisses désigner. Les demi-tours, les entrées de boucle et les endroits où beaucoup d'activités démarrent ou s'arrêtent font exception, puisque chacun est une raison visible de s'arrêter. La page de la section nomme la raison gardée pour chaque extrémité, comme le décrit [Lire une section](../../reading-a-section/).

Les sections sont disjointes par construction. Aucun chevauchement n'est retiré après coup.

## 4. Le soutien

Un tronçon devient une section quand assez d'activités le couvrent, et ce nombre dépend de sa longueur :

| Longueur | Passages nécessaires |
|---|---|
| moins de {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} à {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} à {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m et plus | {{fact sections.visitTiers.visits4}} |

Une bibliothèque de plus de {{fact sections.visitTiers.libraryOver}} activités demande {{fact sections.visitTiers.libraryExtra}} passage de plus dans chaque ligne. Il y a aussi une longueur minimale, {{fact sections.minLengthMetres}} mètres par défaut.

## 5. La géométrie

La part de chaque activité sur le tronçon est réduite à un seul passage. Le détecteur choisit le médoïde, l'activité la plus proche de toutes les autres, et trace la section le long des points de cette activité. Les autres passages sont mesurés par rapport à cette ligne pour la confiance et la dispersion de la section. Une section est toujours un terrain que quelqu'un a réellement parcouru. Jamais une moyenne, jamais un assemblage de plusieurs activités.

## 6. Quand une ligne bouge

Une nouvelle activité peut amener le détecteur à préférer une ligne légèrement différente pour une section. Une ligne qui se décale latéralement de {{fact sections.sidewaysWaitMetres}} mètres au plus, et dont les extrémités bougent de moins de {{fact sections.endWaitMetres}} mètres, est retracée tout de suite. Une ligne qui se décale plus, ou dont une extrémité bouge plus, attend que {{fact sections.changeConfirmations}} activités de suite la tracent là. Une section dont l'usage passe sur un chemin voisin de l'ancien le suit, mais deux chemins distants de quelques mètres ne peuvent pas se relayer pour être tracés. Les activités synchronisées ensemble comptent chacune pour une, donc une bibliothèque synchronisée d'un coup finit sur la même ligne qu'une synchronisée sortie après sortie.

## Un seul bassin

Par défaut, tous les sports sont détectés ensemble, donc une route qu'un coureur et un cycliste partagent porte les passages des deux. Le sport de la section est déterminé à partir des passages après la coupure.
