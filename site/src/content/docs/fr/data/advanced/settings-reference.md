---
title: L'écran Réglages, ligne par ligne
description: Où se trouve chaque réglage dans l'onglet Réglages, quelles lignes n'apparaissent que parfois, et ce que sont les choix de Affichage, Cartes et Stockage.
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

Voici l'onglet Réglages tel qu'il est construit, groupe par groupe. Une ligne marquée « parfois » reste cachée tant que ce dont elle a besoin n'est pas là.

## L'onglet, de haut en bas

En haut, la ligne **{{label settings.account}}**, qui ouvre ton compte. Une ligne hors ligne s'affiche au-dessus quand le téléphone n'a pas de réseau, et une carte sur l'autorisation d'enregistrement apparaît quand l'enregistrement en a besoin. L'icône des appareils liés est en haut à droite de l'onglet.

| Groupe | Lignes |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}}, et **{{label layout.editScreens}}**, une ligne qui liste chaque écran que tu peux organiser |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (parfois), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}}, et, quand ils sont proposés, {{label support.tipTitle}} et un lien pour s'abonner à intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, et, avec le mode débogage débloqué, l'interrupteur {{label settings.debugMode}}, puis le tableau de bord développeur une fois qu'il est activé |

Sous les groupes, la ligne de version. {{fact debug.unlockTaps}} touches dessus, chacune dans les {{fact debug.unlockSeconds}} secondes après la précédente, débloquent l'interrupteur **{{label settings.debugMode}}**. Activer le mode débogage ajoute le tableau de bord développeur et des diagnostics sur les pages d'activité, de section et de parcours.

La ligne **Backup & restore** affiche une note à la place d'une date tant que les sauvegardes sont en pause pour la clé de récupération, et ne montre la date de la dernière sauvegarde que si la sauvegarde automatique est activée.

## {{label settings.display}}

**{{label settings.appearance}}** est Système, Clair ou Sombre. **{{label settings.units}}** est Auto, Métrique ou Impérial, où Auto suit ta préférence intervals.icu quand un compte est connecté, et sinon les réglages régionaux du téléphone. **{{label settings.formDisplay}}** est Auto, Absolu ou Pourcentage. **{{label settings.primarySport}}** est Vélo, Course à pied ou Natation. **{{label settings.language}}** liste les langues dans lesquelles l'app est traduite, soit {{fact app.locales.length}} versions en comptant les variantes régionales.

## {{label settings.maps}}

**{{label settings.terrain3D}}** est Désactivé, Intelligent ou Toujours. Intelligent dessine en 3D les cartes du fil et des activités quand les points le plus bas et le plus haut d'un parcours sont distants d'au moins {{fact maps.smartReliefMetres}} m. **{{label settings.defaultStyle}}** choisit le fond de carte, et **{{label settings.smartFallback}}** dit vers quoi un style satellite intelligent se replie là où l'imagerie est médiocre. **{{label settings.customiseByActivity}}** règle un style de carte pour chaque type d'activité. La carte de chaleur et la liste des activités qui en sont exclues se trouvent ici aussi, et désactiver la carte de chaleur supprime ses tuiles.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** est l'une de {{fact maps.tileBudgetChoicesMb}} Mo, et démarre à {{fact maps.tileBudgetDefaultMb}}. Un mégaoctet ici vaut un million d'octets. **{{label settings.clearMapCaches}}**, affiché dès qu'il y a un cache de cartes à vider, supprime les tuiles de cartes, les tuiles de la carte de chaleur et les aperçus 3D, et elles reviennent au fil de ton usage des cartes. **{{label settings.clearAllReload}}** vide les activités, les tracés et la correspondance des parcours en cache et les télécharge de nouveau, et n'est pas disponible dans la démo. Les activités et les flux ne sont jamais supprimés selon leur ancienneté.

## {{label planReminder.pageTitle}}

La page contient le rappel de plan, **{{label planReminder.switch}}**, désactivé jusqu'à ce que tu l'actives. Il nomme chaque matin les séances et les courses du jour, ne dit rien un jour vide, et le téléphone en garde 14 jours, donc ils s'arrêtent si tu n'ouvres pas Veloq pendant 14 jours. Avec un compte intervals.icu, elle a aussi un groupe **{{label planExchange.group}}** avec **{{label planExchange.switch}}**, désactivé jusqu'à ce que tu l'actives, et dessous une ligne qui dit quand il a envoyé pour la dernière fois et combien d'entrées attendent. Une ligne de montres dit à quelles montres intervals.icu envoie les séances. Ce que l'interrupteur envoie, les deux autorisations qu'il demande et ce que fait sa désactivation sont dans [échanger les plans](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Affiché seulement tant qu'une source intervals.icu est connectée. La fenêtre commence à {{fact sync.activityDays}} jours. Le curseur ne permet que de remonter plus loin, et montre environ combien d'activités cela représente et une borne basse du temps que cela prend, parce qu'intervals.icu limite la vitesse à laquelle on peut les demander.
