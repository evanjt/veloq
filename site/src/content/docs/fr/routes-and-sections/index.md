---
title: Itinéraires et sections
description: Comment Veloq repère les routes que tu refais encore et encore, et ce qu'il en fait.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Tu roules sur les mêmes routes. Veloq le remarque.

Un **itinéraire** est une sortie entière que tu as faite plus d'une fois, comme la boucle du dimanche. Une **section** est un bout de route à l'intérieur de tes sorties que tu traverses sans cesse, comme la côte à la sortie de la ville. Les itinéraires répondent à « comment cette activité se compare-t-elle ? ». Les sections répondent à « comment suis-je monté dans cette côte, à chaque fois ? ».

Les deux sont calculés sur ton téléphone, à partir de traces que tu as déjà. Rien n'est envoyé nulle part pour les trouver.

## Pour commencer

- [En cinq minutes](in-five-minutes/) : ce que tu verras, et ce qu'il faut toucher.
- [Lire une section](reading-a-section/) : les temps, le record, la tendance.
- [Corriger une section](fixing-a-section/) : renommer, rogner, fusionner, désactiver.
- [Quand une section ou un itinéraire change](when-a-section-changes/) : pourquoi une ligne bouge, se divise, fusionne ou disparaît, et comment le lire.
- [Suivre un itinéraire](following-a-route/) : parcourir un itinéraire enregistré, le téléphone comptant les points.

## Le détail

Pour quand tu veux la méthode et les chiffres.

- [Comment les sections sont trouvées](advanced/how-sections-are-found/)
- [Comment les itinéraires sont appariés](advanced/how-routes-are-matched/)
- [Quand un temps est un record](advanced/when-a-time-is-a-record/)
- [Réglages fins](advanced/tuning/)
- [Constantes](advanced/constants/)
