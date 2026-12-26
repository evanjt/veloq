---
title: GPS et pause automatique
description: Le rythme des demandes de position, les positions que Veloq garde, ce qu'il fait quand le signal disparaît, et quand une activité se met en pause toute seule.
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

Une activité GPS est une liste de points, chacun étant une position avec une heure et, en général, une précision. Cette page explique à quel rythme Veloq en demande un, lesquels il garde, et quand un arrêt devient une pause.

Tu règles l'essentiel sous **{{label recording.settings}}**, dans les groupes **{{label recording.settingsGps}}** et **{{label recording.settingsAutoPause}}**. Le filtre de précision, le délai de l'auto-pause et les seuils de vitesse se trouvent derrière une ligne au bas de la page, **{{label recording.fineTuning}}**, qui affiche **{{label recording.fineTuningDefault}}** tant que tu n'en changes aucun.

## À quel rythme le téléphone est sollicité

**{{label recording.gpsMode}}** choisit l'un de trois préréglages. Chacun fixe une précision que le service de localisation du téléphone doit viser, et le temps d'attente entre deux points.

| Préréglage | Précision demandée au téléphone | Temps entre deux points |
|---|---|---|
| {{label recording.gpsModes.high}} (par défaut) | Le meilleur niveau que la plateforme offre pour la navigation | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Élevée | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Équilibrée | {{fact recording.gpsIntervals.batterySaver}} s |

Aucun ne filtre par distance, donc le téléphone livre un point à chaque intervalle, que tu aies bougé ou non. La pause automatique et la surveillance du signal ont besoin de ces points, et un filtre de distance n'en enverrait aucun tant que tu restes immobile.

## Quels points sont gardés

Un point est écarté quand il est :

- **Trop imprécis.** Moins précis que le **{{label recording.accuracyFilter}}**, qui vaut {{fact recording.accuracyDefaultMetres}} m tant que tu ne le changes pas. Tu peux le régler de {{fact recording.accuracyBoundsMetres.min}} à {{fact recording.accuracyBoundsMetres.max}} m, par pas de 5 m, ou de 15 ft si tu utilises les unités impériales. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Un point sans valeur de précision est gardé, puisque rien ne dit qu'il est imprécis. Un point meilleur que {{fact recording.gpsGoodMetres}} m compte comme bon sur l'indicateur de signal.
- **Daté d'avant le début de l'activité**, c'est-à-dire une position que le téléphone avait gardée en mémoire d'un moment ou d'un endroit précédent.
- **Pas plus récent que le dernier point gardé.** Le suivi au premier plan et la tâche d'arrière-plan peuvent tous deux livrer un point au moment où l'appli quitte l'écran, et seul le plus récent est utilisé.
- **Trop loin pour être vrai.** Voir la section suivante.

### Le garde-fou contre les sauts

Un saut entre deux points qui suppose une vitesse supérieure à un plafond relève du bruit GPS, un rebond sur un mur ou un premier point tombé sur la mauvaise rue, et il est refusé. Le plafond dépend du sport.

| Famille de sport | Plafond |
|---|---|
| Vélo, et tout sport qui n'est ni la course ni la marche | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Course à pied | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Marche | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Si {{fact recording.reanchorFixes}} points refusés d'affilée concordent entre eux, c'est que la première position était la mauvaise. La trace repart alors du nouvel endroit et n'ajoute aucune distance pour ce saut, comme pour n'importe quelle coupure.

### Distance, vitesse et dénivelé

La distance est la somme des segments en ligne droite entre les points gardés. La vitesse affichée à l'écran est ce segment divisé par son temps. Le dénivelé de la tuile en direct est la moyenne de trois lectures d'altitude, et une montée ou une descente compte dès qu'elle dépasse {{fact recording.elevationGainMetres}} m par rapport au dernier niveau compté. L'écran de relecture, l'enregistrement sauvegardé et le fichier envoyé utilisent à la place le chiffre du moteur pour le dénivelé, alors la tuile en direct peut afficher un peu autre chose que la sortie terminée.

## Quand le signal disparaît

Veloq guette les trous dans les points.

- **Une activité qui n'a reçu aucun point depuis son début** affiche une bannière après {{fact recording.gpsWarningSeconds}} s, et après {{fact recording.gpsAlertSeconds}} s la bannière gagne des boutons : **{{label recording.gpsAlertStop}}**, et une action qui s'attaque à la cause : ouvrir les réglages du téléphone, activer la localisation, ou autoriser la localisation précise. Elle nomme la cause quand elle la connaît : localisation désactivée sur le téléphone, ou localisation approximative seulement. Elle reste en haut de l'écran d'enregistrement sans jamais le couvrir, donc l'activité reste visible et **{{label recording.controls.pause}}** reste à portée. Ferme-la pour continuer sans GPS. Quand l'autorisation est approximative, cette bannière s'affiche dès le départ à la place, et la suivante n'est pas répétée.
- **Un signal perdu plus tard dans l'activité** affiche la bannière après {{fact recording.gpsWarningSeconds}} s sans point, et aucune alerte. La bannière disparaît quand un point revient.

Une autorisation de localisation refusée met l'activité en pause. Avec une autorisation approximative, tous les points sont écartés, parce que la localisation approximative est trop grossière pour tracer un parcours. Android peut activer la localisation, ou élargir l'autorisation, depuis l'appli. iOS ne peut qu'ouvrir ses propres Réglages.

## Pause automatique

La pause automatique est activée par défaut, et ne fonctionne que pour une activité GPS. Elle arrête le chrono quand tu ne bouges pas, et le relance quand tu repars.

{{diagram auto-pause-decides}}

### Ce qui compte comme un arrêt

La vitesse d'arrêt dépend de la famille du sport. Ouvre **{{label recording.fineTuning}}** et change-la sous **{{label recording.settingsAutoPauseThreshold}}**, de {{fact recording.autoPauseSpeedBoundsKmh.min}} à {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Famille de sport | Vitesse d'arrêt |
|---|---|
| Vélo | sous {{fact recording.autoPauseKmh.cycling}} km/h |
| Course à pied | sous {{fact recording.autoPauseKmh.running}} km/h |
| Marche et tous les autres sports | sous {{fact recording.autoPauseKmh.walking}} km/h |

Un sport qui n'est ni le vélo ni la course prend le chiffre le plus bas. Trop haute, une vitesse d'arrêt retirerait de vrais mouvements d'une moyenne. Trop basse, elle ne garderait que la dérive.

### Combien de temps, et comment ça reprend

- La vitesse doit rester sous la vitesse d'arrêt pendant le **{{label recording.autoPauseDelay}}**, {{fact recording.autoPauseWaitSeconds}} s par défaut, que tu peux régler de {{fact recording.autoPauseWaitBoundsSeconds.min}} à {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Elle ne se déclenche jamais avant ton premier mouvement. Un cycliste encore en train de clipser ses pédales au départ n'est pas mis en pause.
- La pause est datée du moment où tu t'es arrêté, pas du moment où Veloq l'a remarqué, donc l'attente n'est pas comptée dans le temps de déplacement.
- Elle reprend quand tu atteins {{fact recording.autoPauseResumeFactor}} fois la vitesse d'arrêt. L'écart entre les deux évite que le bruit de vitesse autour du seuil ne mette l'activité en pause puis en marche, encore et encore.
- Une pause que tu as faite toi-même n'est jamais reprise à ta place. Seule une pause créée par la pause automatique se termine quand tu repars.
- Si tu désactives la pause automatique alors qu'elle t'a mis en pause, cette pause devient la tienne, et se termine quand tu appuies sur **{{label recording.controls.resume}}**.
