---
title: Séances planifiées et parcours
description: Démarrer une séance depuis ton calendrier intervals.icu, comment les étapes se déroulent, et suivre un parcours enregistré pendant que tu enregistres.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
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
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Si tu planifies ton entraînement dans intervals.icu, Veloq peut lancer le plan pour toi. Une bibliothèque sans calendrier (fichiers seuls, Garmin, ou bibliothèque de santé) n'a aucune séance planifiée à proposer, mais ton propre plan marche quand même. L'écrire est sur [planifier ton entraînement](../../fitness/planning/).

## Partir d'un plan

Ouvre **{{label recording.startActivity}}**. Les séances planifiées du jour y sont listées. Appuie sur **{{label recording.startWithPlan}}** à côté de l'une d'elles : le plan est attaché. L'enregistrement démarre dans le sport de la séance, sauf si tu as choisi sur cet écran un autre sport de la même famille, le vélo ou la course à pied. Ainsi **{{label activityTypes.VirtualRide}}** au-dessus d'une sortie planifiée garde le plan en intérieur, et **{{label activityTypes.Treadmill}}** au-dessus d'une course planifiée fait de même. Tout autre choix, ou aucun, laisse le sport de la séance, et un sport qui n'est que la valeur par défaut ne change jamais un plan.

{{walk feed-record}}

Veloq copie le plan au démarrage. Si tu modifies la séance dans intervals.icu en cours de route, l'enregistrement garde la copie avec laquelle il a commencé. L'activité terminée est associée à l'événement du calendrier au moment de l'envoi.

## Partir d'une ligne de ton plan de la semaine

Une nouvelle ligne de course, de vélo ou de natation peut prendre des étapes depuis **{{label weekPlan.buildSteps}}** avant d'être enregistrée. Si tu modifies les étapes d'une séance enregistrée, Veloq liste les entrées à venir qui en gardent une copie, chacune avec un interrupteur. Active celles qui doivent recevoir la modification et appuie sur appliquer. Un seul Annuler les remet comme avant. Les copies que tu as modifiées depuis et les jours déjà passés ne sont pas listés.

Les séances et les courses de ton propre plan de la semaine pour aujourd'hui, et celles qui n'ont aucun jour, sont listées sous les séances du calendrier avec le même **{{label recording.startWithPlan}}**. Une note, une absence ou un objectif se lit et ne se démarre pas, donc il n'y est jamais. Une ligne qui porte une séance de musculation démarre à partir de sa propre copie, faite quand tu l'as planifiée : modifier ou supprimer ensuite la séance enregistrée ne touche jamais une ligne déjà planifiée. Une séance copiée démarre à partir de ses séries, et toute autre ligne lance un enregistrement simple de son sport, ou du sport de la même famille que tu as choisi, comme plus haut. Quand tu enregistres, l'activité est rattachée à la ligne, et une ligne déjà utilisée pour enregistrer n'est plus proposée. Abandonner l'enregistrement laisse la ligne comme elle était. La ligne reste dans Veloq, sauf si tu actives **{{label planExchange.switch}}** sur la page **{{label planReminder.pageTitle}}**. Activé, la ligne est envoyée avec son jour, son sport, son texte, sa durée, sa distance, ses étapes et sa note, et l'appariement peut partir aussi. Désactivé, seul le numéro d'une séance du calendrier part avec l'envoi, comme avant. Voir [échanger les plans](../../sources/exchanging-plans/).

## Choisir l'entrée à laquelle répond un enregistrement

La revue d'un enregistrement a une ligne **{{label recording.plan.row}}** quand l'enregistrement vient d'une entrée, ou que la semaine en compte une ouverte. Elle montre l'entrée, ou **{{label recording.plan.choose}}**. Touche-la pour choisir une autre entrée ouverte de la semaine, la tienne ou celle du calendrier, ou **{{label recording.plan.none}}**. Elle ne demande jamais rien et ne bloque jamais Enregistrer. Le choix est gardé dans Veloq tout de suite, sans réseau, donc l'entrée apparaît faite aussitôt. Le numéro de la séance du calendrier part vers intervals.icu avec l'envoi seulement quand l'entrée à laquelle répond l'activité est la séance dont tu es parti. Tout autre choix, ou aucun, n'envoie aucun numéro. Aucune entrée après un départ depuis une entrée laisse l'activité hors de tout plan, donc l'appariement du calendrier ne la ramène pas.

### Les étapes d'une ligne

Quand les mots d'une ligne se lisent comme des étapes pour son sport, par exemple `4x8min hard, 2min easy`, la feuille liste les étapes avec leurs durées et leurs distances sous le texte, à côté de **Follow these steps**. L'interrupteur est désactivé pour une nouvelle ligne. Une fois activé, un enregistrement lancé depuis la ligne déroule ces étapes comme celles d'une séance du calendrier. Une ligne dont les mots ne se lisent pas comme des étapes, une séance de musculation enregistrée, et un sport sans lecture restent du texte, et n'affichent ni la liste ni l'interrupteur. Modifier les mots pour qu'ils se lisent autrement remet l'interrupteur sur désactivé.

Une cible dans les mots devient la cible de l'étape. Ainsi `4x8min @ 95-100%, 2min easy` sur une séance de vélo suit quatre étapes de 8 minutes à 95 à 100 % de la FTP, et l'enregistrement affiche la barre des étapes. Veloq lit `% FTP`, les watts, une zone de puissance, `% LTHR`, `% FC max`, les bpm, une zone de fréquence cardiaque et une allure comme `4:30/km`. Un pourcentage ou une zone sans mesure nommée est de la puissance, et seulement sur une séance de vélo. Un pourcentage est converti en watts ou en bpm par le seuil enregistré pour le sport. Sans seuil enregistré, le pourcentage reste seul. Des mots qui nomment deux cibles, ou une cible que Veloq ne sait pas placer, restent des mots. <!-- figure: an example of a line's words, not a stored figure -->

## Donner une activité à une entrée après coup

Ouvre le jour de l'entrée depuis l'écran du plan. Une séance ou une course d'aujourd'hui ou d'un jour passé sans activité affiche **{{label weekPlan.chooseActivity}}**. Touche-la et choisis dans la liste. Les activités du jour de l'entrée viennent en premier, puis les jours les plus proches, et les flèches font avancer la liste d'une semaine. Rien n'est choisi à ta place. Un toucher sur une ligne donne l'activité à l'entrée et ferme la liste.

Une activité déjà sur une autre entrée le dit sur sa ligne, et la prendre la déplace : l'avis nomme l'entrée d'où elle vient. Quand une entrée a une activité, son menu propose **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** et **{{label weekPlan.removeActivity}}**, chacun un seul changement avec un seul Annuler. Retirer une activité qu'intervals.icu avait appariée la laisse hors de tout plan, donc la prochaine synchronisation ne la ramène pas. Un appariement fait par intervals.icu dit **{{label weekPlan.pairedOnSource}}**. Cela marche de la même façon sur tes propres entrées et sur les séances et courses reçues du calendrier, et rien n'est envoyé à intervals.icu. Une activité d'un autre jour reste sur son propre jour. Seule l'entrée la montre comme faite.

## Choisir l'entrée depuis l'activité

Une activité qui répond à une entrée du plan affiche une ligne **{{label weekPlan.planRow}}** sous ses étiquettes, avec le nom et le jour de l'entrée. Touche-la pour ouvrir ce jour. Sans entrée, la page ne dessine rien et ne suggère rien.

Le menu de l'activité propose **{{label weekPlan.addToPlan}}**, ou **{{label weekPlan.changePlanEntry}}** quand elle a une entrée. La liste montre les entrées de la semaine, le jour de l'activité d'abord, et les flèches font avancer la semaine. Une entrée qui a déjà une activité le dit, et celle-ci s'ajoute à côté. En bas, **{{label weekPlan.newFromActivity}}** reprend le jour, le sport et le nom de l'activité et laisse vides la durée et la distance prévues. **{{label weekPlan.notInPlan}}** n'apparaît que lorsque l'activité a une entrée. Chaque choix est un seul changement avec un seul Annuler.

## Comment les étapes se déroulent

- Une étape chronométrée décompte sur l'horloge de déplacement, donc une pause ne la grignote pas.
- Une étape fixée en distance se termine quand tu l'as parcourue.
- Une étape sans l'un ni l'autre attend que tu appuies sur **{{label recording.workoutNext}}**. Le guide affiche **{{label recording.workoutPressNext}}** à côté de l'étape et ne montre aucun compte à rebours.
- Une rampe montre la cible atteinte, donc à mi-chemin d'une rampe de 100 à 200 W le guide affiche 150 W.
- Un objectif s'affiche comme le plan l'a écrit, et pour la puissance et la fréquence cardiaque, la valeur réelle tirée de ton seuil est à côté, par exemple `75% FTP (180 W)`. Un objectif d'allure reste tel qu'écrit.

Quand tu enregistres, Veloq garde avec l'activité le moment où chaque étape a commencé et fini, et son onglet des graphiques les montre sous **{{label activityDetail.planSteps.title}}**. Voir [dans une activité](../../activities-and-the-map/inside-an-activity/). Un rognage dans la revue déplace les étapes avec lui, comme il déplace les tours, et une étape rognée en entier disparaît. Une étape que tu n'as jamais atteinte reste dans la liste comme **{{label activityDetail.planSteps.notReached}}**. Un plan très long garde ses étapes sans leurs mots, et un plan trop long même ainsi n'en garde aucune. L'activité est enregistrée dans les deux cas.

Un changement d'étape s'affiche sur l'écran d'enregistrement. L'écran verrouillé montre l'étape en cours, sa cible et le temps ou la distance restants, par exemple `Step 3 of 8 · 250–270 W · 2:40 left` : sur Android dans la notification, sur un iPhone dans la Live Activity. Une étape fixée ni par le temps ni par la distance dit qu'elle t'attend. Un changement d'étape n'est pas annoncé à voix haute. Chaque étape qui se termine clôt un tour à sa propre limite, donc les tours correspondent au plan. Ton téléphone vibre une fois à chaque changement seulement si tu actives Vibrate at each step sur la page du plan d'entraînement, désactivé tant que tu ne le fais pas.

## Partager les étapes comme fichier d'entraînement

Ouvre une ligne enregistrée de ton plan de la semaine qui se lit comme des étapes, et **{{label weekPlan.shareFit}}** les envoie comme fichier d'entraînement FIT, qu'une appli ou un appareil qui lit ces fichiers peut ouvrir. Les pourcentages d'un seuil sont convertis en watts ou en battements par minute d'après tes seuils enregistrés. Une cible que le fichier ne peut pas contenir est omise, et la feuille dit quelle étape a perdu quoi au-dessus du bouton : une rampe est gardée comme sa plage, une plage de zones comme sa première zone, un pourcentage sans seuil enregistré est abandonné, et les notes au-delà du champ sont coupées. Modifie la ligne et enregistre-la avant de partager, puisque le fichier est fait à partir de la ligne enregistrée.

## Une séance de musculation planifiée

Une séance de musculation planifiée est lue ligne par ligne. Une ligne comme `Squat 3x10 40 kg rest 90s` devient un exercice de trois séries de dix, à quarante kilogrammes, avec quatre-vingt-dix secondes de repos. Une fourchette comme `3x8-12` planifie le nombre le plus bas. Une ligne que Veloq ne sait pas lire est gardée comme note, donc rien ne se perd. [Séances de musculation](../strength-workouts/) explique comment la séance est enregistrée.

La revue d'une séance de musculation a la même ligne **{{label recording.plan.row}}**, sous son nom. Le choix est gardé avec la séance, donc une séance qui s'enregistre d'elle-même, après un nouveau départ ou une longue attente, répond à l'entrée que tu y as choisie.

## Suivre un parcours enregistré

Sur l'écran d'enregistrement, appuie sur une ligne de parcours sur la carte, ou choisis **{{label recording.routeOverlay.title}}**. Veloq propose tes propres parcours enregistrés pour ce sport qui partent près de toi, puis **{{label recording.routeOverlay.allRoutes}}**. Rien n'est suivi tant que tu n'en as pas choisi un, et une section ne peut pas être suivie.

Pendant que tu suis, l'écran montre la distance restante. Le prochain virage est annoncé à l'avance, et une sortie de parcours est signalée sur le moment, avec une vibration sur Android. Les indications de virage restent à l'écran. [Suivre un parcours](../../routes-and-sections/following-a-route/) donne les règles pour être sur le parcours, en sortir et y revenir.
