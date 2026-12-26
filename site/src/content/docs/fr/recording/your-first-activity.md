---
title: Ta première activité
description: Démarrer un enregistrement depuis le fil, ce que montre l'écran pendant que tu bouges, et ce qu'il devient quand tu t'arrêtes.
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

Pas besoin de montre ni de capteur pour enregistrer. Le GPS du téléphone suffit pour une marche, une course ou une sortie à vélo, et le même écran note une séance en intérieur ou une partie de tennis.

## Démarrer

Appuie sur le bouton rond de l'onglet **{{label navigation.feed}}**. Il ouvre **{{label recording.startActivity}}**.

{{walk feed-record}}

Choisis un sport parmi les pastilles. Les derniers que tu as utilisés viennent en premier, et **{{label recording.moreSports}}** montre la liste complète. Un sport relève de l'un de trois modes :

- **Avec GPS** (distance, vitesse et une carte).
- **En intérieur** (un home trainer, un tapis, une piscine) : pas de GPS nécessaire, et les chiffres viennent des capteurs si tu en as.
- **Saisi à la main** : le bouton de démarrage ouvre un formulaire au lieu d'un chrono. La durée que tu tapes se termine au moment où tu touches **{{label recording.continue}}**, donc l'activité commence cette durée plus tôt.

Appuie ensuite sur le bouton de démarrage, qui nomme le sport qu'il lance.

Si tu n'es connecté nulle part, l'écran d'enregistrement te demande d'abord de te connecter. Une bibliothèque avec une connexion Garmin, des fichiers seuls, ou la démo peut aussi enregistrer. Dans ces cas l'activité reste sur le téléphone, puisque Veloq n'a nulle part où l'envoyer.

## Pendant que tu bouges

L'écran montre le chrono et les chiffres du sport, et une carte pour une activité GPS. Tant que tu ne choisis rien d'autre, ce sont ceux que tes capteurs appairés et l'enregistrement lui-même peuvent remplir : vitesse ou allure, distance, temps en mouvement et dénivelé, avec fréquence cardiaque, puissance et cadence ajoutées quand un capteur les fournit. Appuie longuement sur un chiffre pour changer ceux qui s'affichent. Un changement fait sur une activité à vélo reste au vélo, et les courses gardent le leur. Pause, tour et terminer sont sur le même écran, et un verrou évite qu'une poche mette fin à la séance. Verrouille le téléphone ou passe sur une autre app et l'enregistrement continue. Appuie sur **{{label recording.returnToRecording}}** sur n'importe quel écran pour y revenir.

[GPS et pause automatique](../advanced/gps-and-auto-pause/) explique comment la position est filtrée et quand un arrêt devient une pause.

## Quand tu t'arrêtes

**{{label recording.reviewActivity}}** remplit un nom à partir de l'heure de la journée et du sport. Donne-lui un type et des notes. Si tu t'es arrêté tard sur une trace GPS, touche **{{label recording.trim}}** sur la carte pour rogner les extrémités. Puis enregistre, reprends ou abandonne.

Veloq enregistre d'abord sur le téléphone. La première fois qu'un enregistrement pourrait être envoyé, il demande **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** active Auto-upload, et **{{label recording.autoUploadQuestionKeep}}** laisse tes enregistrements sur le téléphone jusqu'à ce que tu en envoies un toi-même.

Une fois qu'intervals.icu confirme un envoi, Veloq relit l'activité et supprime son propre enregistrement. Ce qui reste, c'est l'activité synchronisée dans ta bibliothèque, pas une seconde copie.

## Si elle est interrompue

Un enregistrement est sauvegardé pendant qu'il tourne. Si le téléphone redémarre ou que le système ferme Veloq, ouvre l'écran d'enregistrement et il propose de reprendre. Voir [reprendre un enregistrement](../advanced/resuming-a-recording/).
