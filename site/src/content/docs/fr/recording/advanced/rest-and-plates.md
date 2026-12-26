---
title: Repos et disques
description: Comment le temps de repos est choisi et compté dans une séance de musculation en direct, comment une séance oubliée est repérée, et comment Veloq choisit les disques pour un poids.
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Cette page parle des chiffres derrière deux choses d'une séance de musculation en direct : le repos entre les séries, et les disques sur la barre.

## Repos

### Le régler

Un repos est **désactivé** tant que tu ne le règles pas. Pour un exercice, ou un groupe d'exercices, le menu propose {{fact recording.restPresetsSeconds}} secondes, où 0 signifie désactivé. Une valeur enregistrée qui n'est pas dans la liste y est ajoutée. Pendant qu'un repos court, tu peux le changer par pas de 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Un repos par défaut se règle sous **{{label recording.settings}}**, **{{label strength.equipment.group}}**, et il est donné à chaque exercice au moment où tu l'ajoutes.

### Repos tiré d'une ancienne séance

Quand tu pars d'une séance précédente, Veloq calcule le repos que tu as pris d'après les écarts visibles entre tes séries. Il prend la **médiane**, l'arrondit à un pas de {{fact recording.inferredRestStepSeconds}} s, et la tient entre {{fact recording.inferredRestSeconds.min}} et {{fact recording.inferredRestSeconds.max}} s. Sans écart à lire, il laisse le repos non réglé.

Deux exercices faits à tour de rôle, avec un repos médian entre eux inférieur à {{fact recording.supersetRestSeconds}} s, reviennent en **superset** plutôt qu'en deux exercices séparés.

### Exercices groupés

Les exercices d'un superset ou d'un circuit alternent série par série. Le repos attend la fin du tour, pas entre les exercices à l'intérieur.

### Une séance oubliée

Si {{fact recording.forgottenHours}} heures passent depuis le plus récent de ces trois moments, le début, la dernière série cochée et le début d'un repos, Veloq arrête la séance à ce moment-là, pour qu'une séance laissée en route n'enregistre pas toute une journée. Elle s'enregistre d'elle-même {{fact recording.assumedSaveHours}} heures après ce moment, jamais tant que son bilan est à l'écran.

### L'alerte de repos

La fin d'un repos est une notification programmée ordinaire, intitulée **{{label strength.nowBar.restOver}}**, avec le son par défaut du système. Tant que l'appli est vivante, un minuteur affiche lui-même l'alerte à la place de la notification programmée. Il faut que les notifications soient autorisées. L'alerte part quand la série suivante commence, et quand la séance est terminée, enregistrée ou abandonnée.

Le système décide du moment exact où il livre une notification programmée, et Android peut en livrer une en retard. Veloq l'a mesuré sur un émulateur seulement, pas sur un téléphone, alors prends l'alerte comme un signal et non comme un chronomètre.

## Disques

Tu listes ce que tu possèdes sous **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}** : tes **{{label strength.equipment.bars}}**, tes **{{label strength.equipment.plates}}** et tes **{{label strength.equipment.fixed}}**. La vue de concentration dessine ensuite les disques de chaque côté de la barre.

### Les pas

Un appui sur un poids le déplace d'un pas : 2 kg pour les haltères et les kettlebells, 2,5 kg pour tout le reste, ou 5 lb si tu utilises les livres. Une répétition avance de 1, et un maintien de 5 secondes. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Comment un poids est composé

Veloq choisit, dans cet ordre :

{{diagram plates-are-chosen}}

1. **Une pièce fixe.** Si tu possèdes un haltère ou une kettlebell de ce poids, elle est utilisée sans disques. Un exercice à deux haltères en demande deux, et un exercice à une main ou à la kettlebell en demande un.
2. **Une barre du type propre à l'exercice.** Un exercice à la barre prend d'abord ta barre droite, la plus légère en premier, et ta barre EZ seulement si aucune barre droite ne peut faire le poids. Un exercice nommé pour la barre EZ fait l'inverse. Un exercice à l'haltère prend une poignée d'haltère. La vue de concentration nomme la barre et son poids.
3. **Le moins de disques.** Parmi les façons de composer le même poids sur une barre, il prend celle qui a le moins de disques, et parmi celles-là, celle qui met les disques les plus lourds près de la barre.

Les disques sont comptés pour chaque côté chargé en même temps. Deux haltères ont deux poignées et quatre côtés, donc un disque que tu possèdes en quatre exemplaires en met un de chaque côté, et une paire de disques en met un par côté d'une seule barre.

Un poids est comparé en microgrammes entiers, avec une tolérance de {{fact recording.plateToleranceGrams}} g. C'est assez large pour qu'un poids saisi en livres puis converti tombe sur les disques qui le composent, et assez étroit pour qu'aucun vrai disque ne soit pris pour un autre.

### Un poids impossible à composer

Si ton matériel ne permet pas de faire le poids, Veloq ne l'arrondit pas. La vue de concentration le dit et nomme le poids le plus proche en dessous et le plus proche au-dessus que tes disques peuvent composer, ou le seul qui existe s'il n'y a qu'un côté.

Sous **{{label strength.equipment.title}}**, tu peux aussi **{{label strength.equipment.share}}** ton matériel, en **{{label strength.equipment.import}}** un, et **{{label strength.equipment.clear}}**. Un import remplace le matériel que tu as.
