---
title: Limites
description: Ce que l'enregistrement ne fait pas, les chiffres qui le plafonnent, et les endroits où l'écran en direct et l'activité enregistrée peuvent différer.
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

Voici les limites de l'enregistrement tel qu'il est aujourd'hui, notées pour que tu ne cherches pas ce qui n'existe pas.

## Ce qu'il ne fait pas

- **Il ne parle pas.** Il n'y a pas de coaching vocal. Un lecteur d'écran lit les avis, la bannière de fraction et le début et la fin d'un repos, et Veloq ne dit rien de lui-même.
- **Il ne prend pas de tour tout seul.** Un tour vient du bouton **Lap** ou de la notification Android. La bannière de fraction qui s'affiche à chaque kilomètre ou mile n'est pas un tour et n'est pas écrite dans le fichier.
- **Il ne suit pas une section.** Seuls tes propres parcours enregistrés peuvent être suivis.
- **Il ne démarre pas tout seul depuis l'extérieur de l'appli.** Les actions rapides de l'icône, la tuile des réglages rapides, un raccourci et un bouton de widget ouvrent Veloq avec le sport choisi, et tu appuies toujours sur Start. Un appui dans une poche n'enregistre donc rien.
- **Il n'envoie qu'à intervals.icu.** Rien n'est écrit vers Garmin, Apple Santé ou Health Connect.
- **Il ne prend pas la vitesse d'un capteur de roue.** Un capteur de vitesse et de cadence donne sa cadence. Ses lectures de roue sont lues puis ignorées.
- **Il ne donne pas de distance à une activité en salle**, sauf si un capteur de pied de course en envoie une. Une sortie sur home trainer n'en a pas.
- **Il ne pilote pas un home trainer connecté**, et il n'enregistre ni les intervalles entre battements, ni la fréquence cardiaque sur l'écran verrouillé.
- **Il n'a pas d'exercices personnalisés** dans une séance de musculation, et une séance enregistrée ne peut être ni renommée ni supprimée sur le téléphone. Tu le fais sur le navigateur lié.

## Les chiffres qui le plafonnent

- Une lecture de capteur plus ancienne que {{fact recording.sensorStaleSeconds}} s n'est pas enregistrée. Dans le fichier, un trou est écrit comme une absence de lecture, jamais comme un zéro.
- L'import d'un fichier d'entraînement est refusé au-delà de {{fact recording.workoutImportMaxSteps}} étapes jouées, une fois ses répétitions écrites en entier.
- Un envoi raté est tenté {{fact recording.uploadRetries}} fois en tout. L'attente entre deux essais part de {{fact recording.uploadBackoffSeconds}} s, double à chaque échec, et cesse de croître à {{fact recording.uploadBackoffCapMinutes}} minutes. Au repos, la file revérifie toutes les {{fact recording.uploadRestMinutes}} minutes. Ensuite, l'activité attend **Upload** dans My recordings. Une activité que intervals.icu refuse est gardée, et le dit.
- La copie de l'activité sur le téléphone disparaît une fois l'envoi confirmé, quand Veloq a relu l'activité envoyée. L'activité reste dans la bibliothèque en tant qu'activité synchronisée.

## Où l'écran en direct et l'activité enregistrée peuvent différer

- Le dénivelé de la tuile en direct est calculé lecture après lecture. L'écran de relecture, l'enregistrement sauvegardé et le fichier envoyé utilisent le chiffre du moteur.
- Les séries d'échauffement sont sur l'écran en direct mais pas dans le fichier ni dans le résumé.
- Un fichier de musculation et un envoi suivent les mêmes règles que ceux d'une activité.
