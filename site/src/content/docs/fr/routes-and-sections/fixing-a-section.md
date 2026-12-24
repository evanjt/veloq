---
title: Corriger une section
description: Renommer, rogner, fusionner, désactiver, et ce que chacune de ces actions fait à tes temps.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

La détection trouve juste la plupart des sections et se trompe sur quelques-unes. Chaque correction ci-dessous est à toi de la faire et à toi de la défaire.

## Renommer

Touche **{{label sections.renameTitle}}** et tape un nom que tu reconnaîtras.

{{walk section-rename}}

## Rogner

Fais glisser les poignées de début et de fin pour couper la section où tu veux. Un rognage doit garder au moins {{fact sections.minTrimPoints}} points de la ligne, sinon il est refusé. Une section rognée est un autre bout de route : ses temps sont donc mesurés sur la nouvelle ligne.

{{walk section-trim}}

## Fusionner

Deux sections qui ne forment en réalité qu'une seule route peuvent être réunies. Quand une section en a une semblable tout près, sa page affiche un avis qui le dit. Touche l'avis et la feuille **{{label sections.mergeSections}}** s'ouvre. Choisis l'autre section. Veloq reconstruit la section conservée sur les activités des deux.

{{gallery merge-confirm candidates}}

Avant d'écrire quoi que ce soit, l'aperçu liste les activités qu'une fusion laisserait de côté. Ce sont des activités sans passage sur la ligne conservée. L'activité reste dans ta bibliothèque. Elle n'est simplement pas comptée sur cette section.

## Désactiver

Une section dont tu ne veux pas peut être désactivée, puis réactivée plus tard. Ouvre le menu de la section et choisis **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Quand une correction ne tient pas

Retrouver les sections est une action à part, **{{label settings.reanalyzeSections}}**. Elle laisse tranquilles les sections que tu as rognées ou désactivées.

{{walk detection-rescan}}
