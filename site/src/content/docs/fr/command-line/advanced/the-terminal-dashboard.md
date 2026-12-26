---
title: Le tableau de bord du terminal
description: Les douze onglets de veloq dash, ses touches, la fréquence de ses demandes au téléphone, et la copie scellée qu'il garde pour quand le téléphone est absent.
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---

`veloq dash` surveille la bibliothèque dans un terminal. Il tient une liaison avec le téléphone et dessine ce que le téléphone répond. Il lit et ne change rien, donc il ne demande que le droit de lecture.

## Les onglets

Une touche ouvre chaque onglet, et Tab et les flèches passent de l'un à l'autre. Le tableau de bord n'existe qu'en anglais, donc les noms d'onglets restent ceux de l'écran.

| Touche | Onglet | Ses propres touches |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Entrée ouvre, Espace marque (dix au plus), `f` sport, `s` ordre, `/` recherche |
| `3` | Fitness | `[` et `]` choisissent 42, 90, 180 ou 365 jours |
| `4` | Insights | |
| `5` | Records | `[` et `]` choisissent 42, 90 ou 365 jours, ou tout |
| `6` | Sections | `v` alterne sections et routes, `s` ordre, `/` recherche, Entrée ouvre |
| `7` | Calendar | `[` et `]` avancent de quatre semaines |
| `8` | Zones | `[` et `]` choisissent 7, 28, 90 ou 365 jours, `s` sport |
| `9` | Curves | `[` et `]` comparent 42, 90 ou 365 jours avec la période précédente, `s` courbe |
| `0` | Strength | `[` et `]` choisissent 28, 90 ou 365 jours |
| `-` | Compare | `a` axe, haut et bas choisissent une série, `x` efface les marques |
| `=` | Library | |

Sur chaque onglet, `j` et `k`, Page précédente, Page suivante, Début et Fin déplacent, `r` relit, `c` reconnecte, `m` rend la souris au terminal et `q` quitte. Un clic marche, et un clic droit vaut Échap. `--no-mouse` laisse la souris au terminal dès le départ, pour pouvoir sélectionner du texte.

## Comment les chiffres sont dessinés

Chaque chiffre est dessiné selon sa nature : des aires pleines pour ce qui s'étale dans le temps, des barres pour les totaux, des points avec une étoile pour le meilleur, sur la bande de tendance du moteur, pour les passages dans les sections, et des lignes fines pour les courbes et les comparaisons. Le fondu demande un terminal en couleur 24 bits. Définis `NO_COLOR` pour couper la couleur.

## Interroger le téléphone

Le tableau de bord demande les changements au téléphone environ toutes les 2 secondes, et la séance en direct environ toutes les 10 secondes. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> Le téléphone doit être ouvert pour répondre. Une lecture peut être servie par le court réveil du téléphone, que décrit la [page sur la liaison](../../../connect/advanced/what-the-link-sends/).

## La copie qu'il garde

Ce que le tableau de bord ouvre est gardé scellé à côté du fichier d'appairage, dans `pairing.json.copy`, jusqu'à {{fact dash.copyAnswers}} réponses, et il est dessiné quand le téléphone est absent. Au-delà, les réponses lues il y a le plus longtemps sont supprimées.

La clé du sceau se déduit du fichier d'appairage voisin. Elle protège une copie du dossier prise sans le fichier d'appairage, et elle ne protège pas un ordinateur qu'utilise quelqu'un d'autre à ta place. `--no-copy` ne garde rien et supprime la copie existante.
