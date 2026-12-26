---
title: Séances de musculation
description: Enregistrer une séance de force série par série, se reposer entre les séries, régler tes barres et tes disques, et faire entrer et sortir des séances.
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
---

Une séance de musculation s'enregistre série par série, pas comme un chrono et une carte. Veloq garde le poids, les répétitions et le repos de chaque série, et une fréquence cardiaque si un capteur est appairé.

## Démarrer

Ouvre **{{label recording.startActivity}}**, choisis Weight Training et lance-la. L'écran de départ propose :

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, quand ton calendrier a une séance de musculation pour aujourd'hui.
- **{{label strength.recorder.logPast}}**, un formulaire pour une séance que tu n'as pas enregistrée en direct.
- **{{label strength.recorder.import}}**, pour un fichier de séance.
- Une liste de tes séances récentes, à refaire. Deux séances avec les mêmes exercices comptent pour une seule entrée.
- **{{label strength.recorder.savedWorkouts}}**, et **{{label strength.recorder.removedWorkouts}}**, que tu peux restaurer. Une séance enregistrée peut être lancée et partagée depuis le téléphone. La renommer ou la supprimer se fait dans le navigateur lié, pas sur le téléphone.

{{gallery strength-start history}}

## Pendant la séance

Chaque exercice a une ligne par série : le poids, les répétitions et une coche. Appuie sur un chiffre pour le saisir, appuie sur la coche quand la série est faite. Un changement sur une série se répercute sur les séries en dessous qui avaient la même valeur. Le menu d'une série la marque comme échauffement, comme côté gauche ou droit, ou passe à la suivante. Le menu d'un exercice règle son repos, le retire, ou le regroupe avec celui du dessus ou du dessous.

Deux exercices groupés forment un **{{label strength.recorder.superset}}**, et trois ou plus un **{{label strength.recorder.circuit}}**. Ils alternent série par série, et le repos attend la fin du tour.

Un exercice que tu ajoutes reprend les séries de la dernière séance qui le contenait, avec l'ancienneté indiquée, pour que tu partes de ce que tu as fait. Un mouvement nouveau pour toi commence avec une série vide.

{{gallery strength-live-workout mid-set}}

La barre du bas nomme la série en cours. Pendant un repos, elle décompte, avec un bouton pour l'allonger ou le raccourcir et un autre pour lancer la série suivante.

Quand tu termines une série, sa feuille montre le nombre de répétitions que tu as faites et décompte dans son bouton de confirmation à partir de {{fact recording.setConfirmSeconds}}. Laisse faire, et le nombre est confirmé quand le décompte arrive à zéro. Un appui sur la feuille arrête le décompte, et la série attend que tu la confirmes.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** montre une série à la fois en grands caractères, avec le décompte du repos et les muscles sollicités. Son bouton de réduction dans le coin du bas, ou Retour, te ramène à la séance complète avec la même série en cours.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Sur Android, une montre Garmin qui fait tourner le champ de données de Veloq suit la séance avec toi. Elle reçoit le plan au démarrage et après chaque changement fait sur le téléphone, et un appui sur tour sur la montre coche aussi la série ici. Un petit symbole de montre dans l'en-tête indique si la montre est connectée, attend encore le plan, ou ne répond plus. **{{label strength.watch.undo}}** annule le dernier appui de la montre et la fait revenir en arrière avec lui. Sans montre, rien ne change. Une série que la montre envoie en retard compte quand même : elle arrive dans la séance même après l'arrêt ou la fin sur le téléphone, et une séance abandonnée ici est gardée hors de vue {{fact recording.watchKeepDays}} jours au cas où la montre aurait encore des séries à envoyer.

Tu as lancé la séance suivante sur la montre alors que la précédente attendait encore sur son écran de fin ? Pas de souci. Veloq enregistre la séance arrêtée sous son nom habituel, avec chaque série cochée, et la nouvelle continue. Une séance arrêtée sans aucune série cochée est mise de côté au lieu d'être enregistrée.

Pour continuer à entendre la montre avec le téléphone verrouillé, Android demande que Veloq ait accès aux appareils à proximité. Si tu refuses, la montre suit quand même tant que Veloq est à l'écran.

Le repos est désactivé tant que tu ne l'actives pas. Choisis une valeur par défaut sous **{{label recording.settings}}**, ou règle-le pour un seul exercice. Quand un repos se termine, tu reçois une notification avec la série suivante, sur Android et sur iPhone, donc tu peux quitter l'écran. Sur Android une notification peut arriver en retard, parce que Veloq ne demande pas les alarmes exactes.

Oublié d'enregistrer ? Veloq s'en charge. Une séance arrêtée s'enregistre toute seule {{fact recording.forgottenHours}} heures plus tard, ou dès que la copie de ta montre arrive. Une séance restée en cours sans rien de coché pendant {{fact recording.forgottenHours}} heures est arrêtée à ta dernière action, puis s'enregistre {{fact recording.assumedSaveHours}} heures après. Rien ne s'enregistre tout seul tant que le récapitulatif est à l'écran, le nom que tu y as tapé est celui qu'elle prend, et avec l'app fermée tout se fait à la prochaine ouverture. Chaque changement est conservé au fur et à mesure, donc fermer l'app ne fait rien perdre.

## Barres et disques

Sous **{{label recording.settings}}**, l'écran **{{label strength.equipment.title}}** est l'endroit où tu listes les barres, les disques et les haltères et kettlebells fixes que tu possèdes.

{{walk recording-equipment}}

Une fois listés, la vue de concentration montre quels disques vont de chaque côté. Elle utilise le moins de disques possible, puis les plus lourds d'abord. Un poids qu'elle ne peut pas former est signalé avec le plus proche en dessous et au-dessus. Un mouvement à la barre reçoit la barre droite avant une barre EZ. **{{label strength.equipment.share}}** et **{{label strength.equipment.import}}** déplacent la configuration d'un téléphone à l'autre.

## Enregistrer avec une montre

Un mouvement peut être enregistré sur ce téléphone et sur une montre en même temps. L'enregistrement du téléphone est la séance que tu as menée ici, avec ses séries, ses répétitions et son repos. L'enregistrement de la montre est le fichier propre à la montre, avec les mesures qu'elle a prises, et il arrive dans Veloq par la source connectée dont il vient.

Quand les deux tournent en même temps pendant au moins la moitié du plus court, Veloq en fait une seule séance, comme le décrit [quelle valeur l'emporte](../../sources/advanced/which-figure-wins/). Quand ce n'est pas le cas, associe-les toi-même. Ouvre le mouvement sur ce téléphone, choisis **{{label strength.pairWithWatch}}**, et prends l'enregistrement de ce jour-là. Les séries du téléphone remplacent alors celles de la montre sur la séance unique, et le fichier du téléphone est gardé à côté de celui de la montre.

**{{label strength.unpair}}**, dans la liste **{{label activity.places.title}}** de la séance, rend les deux comme ils étaient : le mouvement du téléphone est de nouveau stocké à partir de son propre fichier, et les séries de la montre reviennent.

Une association faite à la main reste associée au fil des synchronisations suivantes, et une dissociation reste dissociée. Veloq n'associe pas de lui-même un enregistrement dissocié.

Le mouvement du téléphone est envoyé à intervals.icu comme n'importe quel enregistrement. Si intervals.icu détient déjà la copie de la montre, rien de plus n'est envoyé pour le mouvement du téléphone. Sinon il est envoyé sous la séance associée.

## Terminer

Terminer montre la durée, les séries, le volume total et la fréquence cardiaque moyenne s'il y en a une. Donne un nom à la séance.

Les séries d'échauffement restent hors du fichier enregistré et du résumé. Si tu laisses **Strength summary** activé dans les réglages d'enregistrement, une ligne par exercice est écrite dans la description de l'activité sur intervals.icu, puis tes propres notes.

Les séances sont envoyées selon les mêmes règles que n'importe quel enregistrement. Voir [ta première activité](../your-first-activity/). Pour le reste, les chiffres sur les disques et les limites, voir [repos et disques](../advanced/rest-and-plates/).
