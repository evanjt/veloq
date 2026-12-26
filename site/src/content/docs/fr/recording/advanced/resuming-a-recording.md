---
title: Reprendre un enregistrement
description: À quelle fréquence un enregistrement en cours est sauvegardé, ce qui se passe quand le téléphone ferme Veloq en pleine sortie, et comment l'activité revient.
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

Un téléphone peut fermer une appli à tout moment : économiseur de batterie, appel, manque de mémoire. Veloq note un enregistrement au fil de l'eau pour qu'une activité ne soit pas perdue quand ça arrive.

## Ce qui est écrit, et quand

Pendant que tu enregistres, Veloq sauvegarde l'activité sur le téléphone :

- toutes les {{fact recording.backupSeconds}} s,
- à chaque changement d'état, c'est-à-dire une pause, une reprise ou un arrêt,
- à chaque tour,
- et quand l'appli quitte l'écran.

Le minuteur s'arrête quand l'écran s'arrête. Hors du premier plan, chaque lot de positions du service de localisation écrit la sauvegarde, et en salle, c'est chaque lecture de capteur. Une fermeture forcée perd donc au plus un intervalle de l'activité, tant que les écritures aboutissent. Si l'une échoue, l'écran d'enregistrement le dit, car dès lors une fermeture forcée ferait perdre tout ce qui suit la dernière écriture réussie.

L'intervalle est de {{fact recording.backupSeconds}} s parce qu'iOS ne laisse à une appli qu'un court délai pour finir son travail après sa sortie de l'écran.

{{diagram interrupted-ride-returns}}

## Comment l'activité t'est reproposée

À la prochaine ouverture de l'**écran d'enregistrement**, et seulement là, une carte au-dessus du plan demande **{{label recording.resumePrevious}}** et indique quand l'activité a commencé et combien de temps de déplacement elle comptait. C'est une carte et pas une fenêtre surgissante, donc l'écran reste utilisable pendant que tu choisis. Tu as le choix entre :

- **{{label recording.controls.resume}}**, qui ouvre l'activité.
- **{{label recording.resumeLater}}**, qui ferme la question et garde l'activité. Le lancement suivant la redemande.
- **{{label recording.discard}}**, qui supprime la sauvegarde.

Veloq ne demande que si tu es connecté et qu'aucun autre enregistrement n'est en cours. Une sauvegarde d'une activité que la bibliothèque contient déjà, ce qui veut dire que l'activité s'est bien enregistrée avant la fermeture de l'appli, est supprimée au lieu d'être proposée.

## Dans quel état elle revient

Une activité revient **en pause**, et le temps écoulé depuis sa dernière sauvegarde compte comme temps de pause, donc le trou ne s'ajoute pas à ton temps de déplacement. Deux cas diffèrent :

- Une activité que la **pause automatique** avait mise en pause reste en pause automatique, et reprend quand tu repars, comme elle l'aurait fait.
- Quand Android relance Veloq seulement pour livrer un lot de positions, une activité qui enregistrait continue d'enregistrer. Tu étais en mouvement, et les positions portent leurs propres heures.

Appuyer sur Resume poursuit la même activité, avec les mêmes tours, les mêmes champs de données et le parcours que tu suivais.

## Te prévenir hors de l'appli

- **Android.** Si le système a tué le processus, une notification sur le canal **{{label recording.interruptedNotice.channel}}** dit **{{label recording.interruptedNotice.title}}**, et un appui dessus reprend l'activité.
- **iPhone.** La Live Activity est rafraîchie toutes les {{fact recording.liveActivityRefreshSeconds}} s tant que Veloq est vivant. Si {{fact recording.liveActivityStaleSeconds}} s passent sans rafraîchissement, la carte arrête son chrono. Sur une activité GPS, dont les mises à jour de position gardent Veloq éveillé, elle affiche **{{label recording.interruptedNotice.card}}**. Sur une activité en salle, Veloq peut être suspendu sur un téléphone verrouillé pendant qu'il enregistre, donc la carte affiche **{{label recording.interruptedNotice.cardPaused}}** et dit seulement que ses mises à jour sont en pause. Une carte de musculation ne dit jamais que l'enregistrement s'est arrêté, puisque le moteur tient la séance : elle garde l'exercice et la série suivante et ne retire que le compte à rebours du repos. Une carte muette t'enverrait vers une appli qui enregistrait depuis le début, alors la marge est large.
- Après l'arrêt d'une activité sur iPhone, la carte garde ses chiffres finaux sur l'écran verrouillé jusqu'à {{fact recording.liveActivityEndedMinutes}} minutes, en affichant **{{label recording.endedCard}}**.

## Se déconnecter en pleine sortie

Une activité appartient à l'athlète qui l'a lancée. Si tu te déconnectes pendant l'une d'elles, Veloq l'arrête et la garde pour cet athlète. Elle n'est reproposée qu'une fois cet athlète reconnecté, jamais à un autre compte.
