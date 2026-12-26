---
title: Der Einstellungsbildschirm, Zeile für Zeile
description: Wo jede Einstellung im Tab „Einstellungen“ steht, welche Zeilen nur manchmal erscheinen und was die Auswahl bei Anzeige, Karten und Speicher bedeutet.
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

Das ist der Einstellungen-Tab, wie er gebaut ist, Gruppe für Gruppe. Eine Zeile mit „manchmal“ ist versteckt, bis das da ist, was sie braucht.

## Der Tab von oben nach unten

Ganz oben die Zeile **{{label settings.account}}**, die dein Konto öffnet. Eine Offline-Zeile erscheint darüber, wenn das Telefon kein Netz hat, und eine Karte zur Aufzeichnungsberechtigung erscheint, wenn die Aufzeichnung eine braucht. Das Symbol für verknüpfte Geräte sitzt oben rechts im Tab.

| Gruppe | Zeilen |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}} und **{{label layout.editScreens}}**, eine Zeile, die jeden Bildschirm auflistet, den du anordnen kannst |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (manchmal), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}} und, wenn angeboten, {{label support.tipTitle}} und ein Link zum Abonnieren von intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}} und, wenn der Debug-Modus freigeschaltet ist, der Schalter {{label settings.debugMode}} und, sobald er an ist, das Entwickler-Dashboard |

Unter den Gruppen steht die Versionszeile. {{fact debug.unlockTaps}} Tipps darauf, jeder innerhalb von {{fact debug.unlockSeconds}} Sekunden nach dem letzten, schalten den Schalter **{{label settings.debugMode}}** frei. Schaltest du den Debug-Modus ein, kommen das Entwickler-Dashboard und Diagnosen auf Aktivitäts-, Abschnitts- und Routenseiten dazu.

Die Zeile **Backup & restore** trägt statt eines Datums einen Hinweis, solange Backups für den Wiederherstellungsschlüssel pausiert sind, und zeigt das Datum des letzten Backups nur, solange das automatische Backup an ist.

## {{label settings.display}}

**{{label settings.appearance}}** ist System, Hell oder Dunkel. **{{label settings.units}}** ist Auto, Metrisch oder Imperial, wobei Auto deine intervals.icu-Einstellung verwendet, wenn eine verbunden ist, und sonst die Regionseinstellungen des Telefons. **{{label settings.formDisplay}}** ist Auto, Absolut oder Prozent. **{{label settings.primarySport}}** ist Radfahren, Laufen oder Schwimmen. **{{label settings.language}}** listet die Sprachen auf, in die die App übersetzt ist, das sind {{fact app.locales.length}} Sprachversionen, regionale Varianten mitgezählt.

## {{label settings.maps}}

**{{label settings.terrain3D}}** ist Aus, Smart oder Immer. Smart zeichnet Feed-Karten und Aktivitätskarten in 3D, wenn der tiefste und der höchste Punkt einer Route {{fact maps.smartReliefMetres}} m oder mehr auseinanderliegen. **{{label settings.defaultStyle}}** wählt die Basiskarte, und **{{label settings.smartFallback}}** sagt, worauf ein smarter Satellitenstil zurückfällt, wo die Luftbilder schlecht sind. **{{label settings.customiseByActivity}}** legt für jede Aktivitätsart einen Kartenstil fest. Die Heatmap und die Liste der davon ausgeblendeten Aktivitäten stehen ebenfalls hier, und wenn du die Heatmap ausschaltest, werden ihre Kacheln gelöscht.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** ist einer von {{fact maps.tileBudgetChoicesMb}} MB und beginnt bei {{fact maps.tileBudgetDefaultMb}}. Ein Megabyte ist hier eine Million Bytes. **{{label settings.clearMapCaches}}**, sichtbar, sobald es einen Karten-Cache zu leeren gibt, entfernt Kartenkacheln, Heatmap-Kacheln und 3D-Vorschauen, und sie kommen zurück, während du die Karten benutzt. **{{label settings.clearAllReload}}** leert zwischengespeicherte Aktivitäten, Spuren und den Routenabgleich und lädt sie neu herunter, und ist in der Demo nicht verfügbar. Aktivitäten und Datenströme werden nie nach Alter gelöscht.

## {{label planReminder.pageTitle}}

Die Seite enthält die Planerinnerung, **{{label planReminder.switch}}**, aus, bis du sie einschaltest. Sie nennt jeden Morgen die Einheiten und Rennen des Tages, schweigt an einem leeren Tag, und das Telefon hält 14 Tage davon bereit. Öffnest du Veloq 14 Tage lang nicht, hören sie also auf. Mit einem intervals.icu-Konto hat sie außerdem eine Gruppe **{{label planExchange.group}}** mit **{{label planExchange.switch}}**, aus, bis du ihn einschaltest, und darunter eine Zeile, die sagt, wann zuletzt gesendet wurde und wie viele Einträge warten. Eine Hinweiszeile nennt, an welche Uhren intervals.icu Trainings sendet. Was der Schalter sendet, welche zwei Berechtigungen er erfragt und was das Ausschalten bewirkt, steht unter [Pläne austauschen](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Wird nur angezeigt, solange eine intervals.icu-Quelle verbunden ist. Das Fenster beginnt bei {{fact sync.activityDays}} Tagen. Der Regler geht nur weiter zurück und zeigt ungefähr, wie viele Aktivitäten das sind, und eine untere Grenze dafür, wie lange sie dauern, denn intervals.icu begrenzt, wie schnell man sie abfragen kann.
