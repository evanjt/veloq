---
title: Séances planifiées et parcours
description: Démarrer une séance depuis ton calendrier intervals.icu, comment les étapes se déroulent, et suivre un parcours enregistré pendant que tu enregistres.
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Si tu planifies ton entraînement dans intervals.icu, Veloq peut lancer le plan pour toi. Une bibliothèque sans calendrier (fichiers seuls, Garmin, ou bibliothèque de santé) n'a aucune séance planifiée à proposer.

## Partir d'un plan

Ouvre **{{label recording.startActivity}}**. Les séances planifiées du jour y sont listées. Appuie sur **{{label recording.startWithPlan}}** à côté de l'une d'elles : le plan est attaché. L'enregistrement démarre dans le sport de la séance, sauf si tu as choisi sur cet écran un autre sport de la même famille, le vélo ou la course à pied. Ainsi **{{label activityTypes.VirtualRide}}** au-dessus d'une sortie planifiée garde le plan en intérieur, et **{{label activityTypes.Treadmill}}** au-dessus d'une course planifiée fait de même. Tout autre choix, ou aucun, laisse le sport de la séance, et un sport qui n'est que la valeur par défaut ne change jamais un plan.

{{walk feed-record}}

Veloq copie le plan au démarrage. Si tu modifies la séance dans intervals.icu en cours de route, l'enregistrement garde la copie avec laquelle il a commencé. L'activité terminée est associée à l'événement du calendrier au moment de l'envoi.

## Partir d'une ligne de ton plan de la semaine

Les séances et les courses de ton propre plan de la semaine pour aujourd'hui, et celles qui n'ont aucun jour, sont listées sous les séances du calendrier avec le même **{{label recording.startWithPlan}}**. Une note, une absence ou un objectif se lit et ne se démarre pas, donc il n'y est jamais. Une ligne qui porte une séance de musculation démarre à partir de sa propre copie, faite quand tu l'as planifiée : modifier ou supprimer ensuite la séance enregistrée ne touche jamais une ligne déjà planifiée. Une séance copiée démarre à partir de ses séries, et toute autre ligne lance un enregistrement simple de son sport, ou du sport de la même famille que tu as choisi, comme plus haut. Quand tu enregistres, l'activité est rattachée à la ligne, et une ligne déjà utilisée pour enregistrer n'est plus proposée. Abandonner l'enregistrement laisse la ligne comme elle était. La ligne n'est jamais envoyée à intervals.icu : seule une séance du calendrier est associée à l'envoi.

### Les étapes d'une ligne

Quand les mots d'une ligne se lisent comme des étapes pour son sport, par exemple `4x8min hard, 2min easy`, la feuille liste les étapes avec leurs durées et leurs distances sous le texte, à côté de **Follow these steps**. L'interrupteur est désactivé pour une nouvelle ligne. Une fois activé, un enregistrement lancé depuis la ligne déroule ces étapes comme celles d'une séance du calendrier. Une ligne dont les mots ne se lisent pas comme des étapes, une séance de musculation enregistrée, et un sport sans lecture restent du texte, et n'affichent ni la liste ni l'interrupteur. Modifier les mots pour qu'ils se lisent autrement remet l'interrupteur sur désactivé.

Une cible dans les mots devient la cible de l'étape. Ainsi `4x8min @ 95-100%, 2min easy` sur une sortie vélo suit quatre étapes de 8 minutes à 95 à 100 % de la FTP, et l'enregistrement affiche la barre des étapes. Veloq lit `% FTP`, les watts, une zone de puissance, `% LTHR`, `% FC max`, les bpm, une zone de fréquence cardiaque et une allure comme `4:30/km`. Un pourcentage ou une zone sans mesure nommée est de la puissance, et seulement sur une sortie vélo. Un pourcentage est converti en watts ou en bpm par le seuil enregistré pour le sport. Sans seuil enregistré, le pourcentage reste seul. Des mots qui nomment deux cibles, ou une cible que Veloq ne sait pas placer, restent des mots.

## Comment les étapes se déroulent

- Une étape chronométrée décompte sur l'horloge de déplacement, donc une pause ne la grignote pas.
- Une étape fixée en distance se termine quand tu l'as parcourue.
- Une étape sans l'un ni l'autre attend que tu appuies sur **Next step**.
- Un objectif s'affiche comme le plan l'a écrit, et pour la puissance et la fréquence cardiaque, la valeur réelle tirée de ton seuil est à côté, par exemple `75% FTP (180 W)`. Un objectif d'allure reste tel qu'écrit.

Un changement d'étape s'affiche sur l'écran d'enregistrement. Il n'est ni annoncé à voix haute, ni signalé par une vibration, ni affiché sur l'écran verrouillé, et il ne clôt pas un tour.

## Une séance de musculation planifiée

Une séance de musculation planifiée est lue ligne par ligne. Une ligne comme `Squat 3x10 40 kg rest 90s` devient un exercice de trois séries de dix, à quarante kilogrammes, avec quatre-vingt-dix secondes de repos. Une fourchette comme `3x8-12` planifie le nombre le plus bas. Une ligne que Veloq ne sait pas lire est gardée comme note, donc rien ne se perd. [Séances de musculation](../strength-workouts/) explique comment la séance est enregistrée.

## Suivre un parcours enregistré

Sur l'écran d'enregistrement, appuie sur une ligne de parcours sur la carte, ou choisis **{{label recording.routeOverlay.title}}**. Veloq propose tes propres parcours enregistrés pour ce sport qui partent près de toi, puis **{{label recording.routeOverlay.allRoutes}}**. Rien n'est suivi tant que tu n'en as pas choisi un, et une section ne peut pas être suivie.

Pendant que tu suis, l'écran montre la distance restante. Le prochain virage est annoncé à l'avance, et une sortie de parcours est signalée sur le moment, avec une vibration sur Android. Les indications de virage restent à l'écran. [Suivre un parcours](../../routes-and-sections/following-a-route/) donne les règles pour être sur le parcours, en sortir et y revenir.
