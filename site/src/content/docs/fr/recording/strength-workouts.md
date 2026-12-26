---
title: Séances de musculation
description: Enregistrer une séance de force série par série, se reposer entre les séries, régler tes barres et tes disques, et faire entrer et sortir des séances.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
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
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Une séance de musculation s'enregistre série par série, pas comme un chrono et une carte. Veloq garde le poids, les répétitions et le repos de chaque série, et une fréquence cardiaque si un capteur est appairé.

## Démarrer

Ouvre **{{label recording.startActivity}}**, choisis Weight Training et lance-la. L'écran de départ propose :

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, qui enregistre une séance sans la démarrer. Voir plus bas.
- **{{label recording.startWithPlan}}**, quand ton calendrier a une séance de musculation pour aujourd'hui.
- **{{label strength.recorder.logPast}}**, un formulaire pour une séance que tu n'as pas enregistrée en direct.
- **{{label strength.recorder.import}}**, pour un fichier de séance.
- Une liste de tes séances récentes, à refaire. Deux séances avec les mêmes exercices comptent pour une seule entrée.
- **{{label strength.recorder.savedWorkouts}}**, et **{{label strength.recorder.removedWorkouts}}**, que tu peux restaurer. Une séance enregistrée peut être lancée et partagée depuis le téléphone. La renommer ou la supprimer se fait dans le navigateur lié, pas sur le téléphone.

{{gallery strength-start history}}

## Construire une séance

**{{label strength.build.title}}** liste tes exercices dans l'ordre. Chaque exercice a ses séries, et un toucher sur une série ouvre ses répétitions ou sa durée, son poids et son échauffement sur un pavé numérique. **{{label strength.recorder.addExercise}}** ouvre le sélecteur d'exercices. Deux boutons montent ou descendent un exercice, et **{{label strength.recorder.groupWithNext}}** en fait un groupe avec le suivant. Le repos après un exercice, ou après son groupe, a son propre sélecteur. Rien n'exige de glisser.

Chaque série que tu construis est une série prévue. Rien n'est fait tant que tu ne le fais pas. Une séance enregistrée a besoin d'un nom, et elle apparaît sous **{{label strength.recorder.savedWorkouts}}**.

La même page s'ouvre depuis une entrée du plan un jour de musculation : **{{label weekPlan.buildWorkout}}** construit la copie propre de l'entrée, et **{{label strength.build.saveForReuse}}** la garde aussi comme séance enregistrée. Modifier plus tard une séance enregistrée ne change jamais une entrée qui en a été construite. L'heure de l'entrée reste vide à moins que tu ne la tapes, puisque Veloq ne la calcule pas à partir des séries.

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

Sur Android, une montre Garmin qui fait tourner le champ de données de Veloq suit la séance avec toi. Elle reçoit le plan au démarrage et après chaque changement fait sur le téléphone, et un appui sur tour sur la montre coche aussi la série ici. Un petit symbole de montre dans l'en-tête indique si la montre est connectée, attend encore le plan, ou ne répond plus. **{{label strength.watch.undo}}** annule le dernier appui de la montre et la fait revenir en arrière avec lui. Sans montre, rien ne change. Une série que la montre envoie en retard compte quand même : elle arrive dans la séance même après l'arrêt ou la fin sur le téléphone, et une séance abandonnée ici est gardée hors de vue {{fact recording.watchKeepDays}} jours au cas où la montre aurait encore des séries à envoyer. Chaque appui retrouve la série pour laquelle il a été fait, même si tu as ajouté ou retiré des séries ici entre-temps. Si tu changes les répétitions ou le poids d'une même série sur les deux, le dernier changement l'emporte.

L'en-tête contient l'horloge et les séries faites. Avec une fréquence cardiaque qui arrive, il montre aussi la dernière mesure à côté d'une courbe des dernières minutes.

{{gallery strength-live-header heart-rate}}

Touche le symbole de montre pour ouvrir **{{label strength.watch.sheet.title}}**. Elle nomme la montre, dit depuis combien de temps Veloq l'a entendue pour la dernière fois, et dit si le plan est sur la montre ou encore en route. Quand quelque chose ne va pas, un bouton propose le remède, comme renvoyer le plan. Une ligne en bas ouvre la page de la montre Garmin.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Mets la séance en pause sur la montre et le téléphone suit. L'écran laisse place à **{{label strength.recorder.pausedOnWatch}}**, avec le moment de la séance où elle s'est arrêtée et tes séries telles qu'elles étaient. **{{label strength.recorder.resumePaused}}** rend la séance au téléphone. **{{label strength.recorder.finishPaused}}** passe à la revue, qui termine la séance à la pause. Si la montre se tait ensuite, Veloq propose de terminer la séance à l'heure de la pause.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Tu as planifié une séance de musculation pour aujourd'hui, ou pour un jour de cette semaine ? Sans séance en cours, elle ouvre la liste de départ de la montre, juste après la séance vide, marquée Today ou Any day. Démarre-la de là et la séance suit les séries propres de l'entrée, puis répond à l'entrée quand tu la termines. Abandonne la séance et l'entrée reste ouverte. Une entrée faite seulement de mots n'a pas de séries, donc elle n'est pas listée. Une entrée à laquelle tu as répondu ou que tu as supprimée depuis l'envoi de la liste ne démarre rien, et la montre reçoit de nouveau la liste.

Tu as lancé la séance suivante sur la montre alors que la précédente attendait encore sur son écran de fin ? Pas de souci. Veloq enregistre la séance arrêtée sous son nom habituel, avec chaque série cochée, et la nouvelle continue. Une séance arrêtée sans aucune série cochée est mise de côté au lieu d'être enregistrée.

Tout ce qui concerne la liaison est sur une seule page : **{{label remoteLink.title}}**, puis **{{label garminWatch.title}}** sous **{{label remoteLink.groupWatches}}**. La carte du haut nomme la montre, dit où en est la liaison (connectée, plan en route, plan sur la montre, hors de portée) et propose l'étape suivante quand il en faut une, comme **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** liste ce que la montre contient et ce qui a été envoyé sans être encore confirmé. **{{label garminWatch.syncNow}}** envoie les sections qui manquent à la montre et lui demande ce qu'elle contient. **{{label garminWatch.helpTitle}}** replie les étapes d'installation, l'état d'installation de l'écran de séance, un bouton de test et l'activité récente de la liaison.

L'écran Veloq s'ajoute sur la montre, une fois pour chaque sport. Les étapes sont sur [La montre Garmin](../garmin-watch/).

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

Une séance de musculation suivie par ta montre attend que la copie de la montre arrive par intervals.icu avant que le fichier du téléphone soit envoyé. Si la copie arrive, rien de plus n'est envoyé pour la séance du téléphone. Si un jour passe sans elle, Veloq regarde une fois ce jour sur intervals.icu. Une séance de la même session qui s'y trouve est conservée et rien n'est envoyé. Sinon la séance du téléphone est envoyée sous la séance associée, et chaque suivante aussi, jusqu'à l'arrivée d'une nouvelle copie de la montre. Pendant l'attente, la liste **{{label activity.places.title}}** de la séance indique « En attente de la copie de ta montre ». **Envoyer maintenant** saute l'attente. Une séance qu'aucune montre n'a suivie est envoyée tout de suite.

Une montre peut contenir une série que ton téléphone n'a jamais entendue, comme une série faite après le dernier appui. Quand son fichier a des séries terminées après toutes celles que le téléphone a, la page de la séance pose une question, une seule fois : **{{label strength.watchQuestion.keep}}** ou **{{label strength.watchQuestion.add}}**. Ajouter met chaque série avec son heure et les répétitions vides, à toi de les remplir. Ta réponse est gardée pour ce fichier, donc Veloq ne redemande pas, même après une dissociation et une association.

## Terminer

Terminer montre la durée, les séries, le volume total et la fréquence cardiaque moyenne s'il y en a une. Donne un nom à la séance.

Pas prêt à revenir à la séance arrêtée ? **{{label strength.recorder.startAnother}}** sur la revue t'amène à l'écran de départ, et démarrer de là enregistre d'abord la séance arrêtée. Une fois qu'une autre séance tourne, revenir à l'ancienne est refusé, avec une ligne qui dit pourquoi.

Une séance terminée sans aucune série cochée n'est pas enregistrée. Pendant un jour, elle attend sur l'écran de départ comme une ligne avec l'heure de son début, où **{{label strength.recorder.untickedLog}}** ouvre le formulaire avec sa durée remplie et **{{label strength.recorder.untickedDiscard}}** la supprime. Après cela, elle disparaît. Une séance avec une fréquence cardiaque ou un échauffement coché reste dans tes enregistrements et n'est jamais supprimée sans que tu le demandes.

Les séries d'échauffement restent hors du fichier enregistré et du résumé. Si tu laisses **Strength summary** activé dans les réglages d'enregistrement, une ligne par exercice est écrite dans la description de l'activité sur intervals.icu, puis tes propres notes.

Les séances sont envoyées selon les mêmes règles que n'importe quel enregistrement. Voir [ta première activité](../your-first-activity/). Pour le reste, les chiffres sur les disques et les limites, voir [repos et disques](../advanced/rest-and-plates/).
