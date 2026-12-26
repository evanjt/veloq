---
title: The Settings screen, row by row
description: Where each setting sits on the Settings tab, which rows appear only sometimes, and what the choices in Display, Maps and Storage are.
sidebar:
  order: 3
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

This is the Settings tab as it is built, group by group. A row marked "sometimes" is hidden until what it needs is there.

## The tab, top to bottom

At the top, the **{{label settings.account}}** row, which opens your account. An offline row shows above it when the phone has no network, and a card about recording permission shows when recording needs one. The linked-devices icon sits at the top right of the tab.

| Group | Rows |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}}, and **{{label layout.editScreens}}**, one row that lists each screen you can arrange |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (sometimes), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}}, and, when offered, {{label support.tipTitle}} and a link to subscribe to intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, and with debug mode unlocked, the {{label settings.debugMode}} switch, and the developer dashboard once it is on |

Under the groups, the version line. {{fact debug.unlockTaps}} taps on it, each within {{fact debug.unlockSeconds}} seconds of the last, unlock the **{{label settings.debugMode}}** switch. Turning debug mode on adds the developer dashboard and diagnostics on activity, section and route pages.

The **Backup & restore** row carries a note instead of a date while backups are paused for the recovery key, and shows the date of the last backup only while automatic backup is on.

## {{label settings.display}}

**{{label settings.appearance}}** is System, Light or Dark. **{{label settings.units}}** is Auto, Metric or Imperial, where Auto uses your intervals.icu preference when one is connected, and otherwise the phone's regional settings. **{{label settings.formDisplay}}** is Auto, Absolute or Percent. **{{label settings.primarySport}}** is Cycling, Running or Swimming. **{{label settings.language}}** lists the languages the app is translated into, which are {{fact app.locales.length}} locales counting regional variants.

## {{label settings.maps}}

**{{label settings.terrain3D}}** is Off, Smart or Always. Smart draws feed cards and activity maps in 3D when the lowest and highest points of a route are {{fact maps.smartReliefMetres}} m or more apart. **{{label settings.defaultStyle}}** picks the base map, and **{{label settings.smartFallback}}** says what a smart satellite style falls back to where imagery is poor. **{{label settings.customiseByActivity}}** sets a map style for each type of activity. The heatmap and the list of activities hidden from it are here too, and turning the heatmap off deletes its tiles.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** is one of {{fact maps.tileBudgetChoicesMb}} MB, and starts at {{fact maps.tileBudgetDefaultMb}}. A megabyte here is a million bytes. **{{label settings.clearMapCaches}}**, shown once there is a map cache to clear, removes map tiles, heatmap tiles and 3D previews, and they come back as you use the maps. **{{label settings.clearAllReload}}** clears cached activities, tracks and route matching and downloads them again, and is not available in the demo. Activities and streams are never deleted by age.

## {{label planReminder.pageTitle}}

The page holds the plan reminder, **{{label planReminder.switch}}**, off until you turn it on. It names the day's sessions and races each morning, says nothing on an empty day, and the phone holds 14 days of them, so they stop if you do not open Veloq for 14 days. With an intervals.icu account it also has an **{{label planExchange.group}}** group with **{{label planExchange.switch}}**, off until you turn it on, and under it one line saying when it last sent and how many entries wait. A watch line says which watches intervals.icu sends workouts to. What the switch sends, the two permissions it asks for and what turning it off does are on [exchanging plans](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Shown only while an intervals.icu source is connected. The window starts at {{fact sync.activityDays}} days. The slider only goes further back, and shows about how many activities that is and a lower bound for how long they take, because intervals.icu limits how fast they can be asked for.
