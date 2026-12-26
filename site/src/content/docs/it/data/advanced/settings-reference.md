---
title: La schermata Impostazioni, riga per riga
description: Dove sta ogni impostazione nella scheda Impostazioni, quali righe compaiono solo a volte, e quali sono le scelte in Display, Maps e Storage.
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

Questa è la scheda Impostazioni com'è costruita, gruppo per gruppo. Una riga segnata "a volte" resta nascosta finché non c'è ciò che le serve.

## La scheda, dall'alto in basso

In alto, la riga **{{label settings.account}}**, che apre il tuo account. Una riga offline compare sopra quando il telefono non ha rete, e una scheda sul permesso di registrazione compare quando la registrazione ne richiede uno. L'icona dei dispositivi collegati sta in alto a destra della scheda.

| Gruppo | Righe |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}}, e **{{label layout.editScreens}}**, una riga che elenca ogni schermata che puoi sistemare |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (a volte), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}}, e, quando offerti, {{label support.tipTitle}} e un link per abbonarsi a intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, e con la modalità debug sbloccata, l'interruttore {{label settings.debugMode}}, e il pannello per sviluppatori una volta acceso |

Sotto i gruppi, la riga della versione. {{fact debug.unlockTaps}} tocchi su di essa, ciascuno entro {{fact debug.unlockSeconds}} secondi dall'ultimo, sbloccano l'interruttore **{{label settings.debugMode}}**. Accendere la modalità debug aggiunge il pannello per sviluppatori e la diagnostica sulle pagine di attività, sezioni e percorsi.

La riga **Backup & restore** porta una nota al posto di una data mentre i back-up sono in pausa per la chiave di recupero, e mostra la data dell'ultimo back-up solo mentre il back-up automatico è attivo.

## {{label settings.display}}

**{{label settings.appearance}}** è System, Light o Dark. **{{label settings.units}}** è Auto, Metric o Imperial, dove Auto usa la tua preferenza di intervals.icu quando ce n'è una collegata, e altrimenti le impostazioni regionali del telefono. **{{label settings.formDisplay}}** è Auto, Absolute o Percent. **{{label settings.primarySport}}** è Cycling, Running o Swimming. **{{label settings.language}}** elenca le lingue in cui l'app è tradotta, che sono {{fact app.locales.length}} impostazioni locali contando le varianti regionali.

## {{label settings.maps}}

**{{label settings.terrain3D}}** è Off, Smart o Always. Smart disegna le schede del feed e le mappe delle attività in 3D quando il punto più basso e il più alto di un percorso distano {{fact maps.smartReliefMetres}} m o più. **{{label settings.defaultStyle}}** sceglie la mappa di base, e **{{label settings.smartFallback}}** dice a cosa torna uno stile satellitare smart dove le immagini sono scarse. **{{label settings.customiseByActivity}}** imposta uno stile di mappa per ogni tipo di attività. Anche la heatmap e l'elenco delle attività nascoste da essa stanno qui, e spegnere la heatmap ne elimina le tessere.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** è uno tra {{fact maps.tileBudgetChoicesMb}} MB, e parte da {{fact maps.tileBudgetDefaultMb}}. Un megabyte qui è un milione di byte. **{{label settings.clearMapCaches}}**, mostrato quando c'è una cache di mappa da svuotare, rimuove le tessere di mappa, le tessere della heatmap e le anteprime 3D, e tornano man mano che usi le mappe. **{{label settings.clearAllReload}}** svuota le attività in cache, i tracciati e la corrispondenza dei percorsi e li scarica di nuovo, e non è disponibile nella demo. Attività e flussi non vengono mai eliminati per età.

## {{label planReminder.pageTitle}}

La pagina contiene il promemoria del piano, **{{label planReminder.switch}}**, spento finché non lo accendi. Ogni mattina nomina le sedute e le gare del giorno, non dice nulla in un giorno vuoto, e il telefono ne tiene 14 giorni, quindi si fermano se non apri Veloq per 14 giorni. Con un account intervals.icu ha anche un gruppo **{{label planExchange.group}}** con **{{label planExchange.switch}}**, spento finché non lo accendi, e sotto una riga che dice quando ha inviato l'ultima volta e quante voci aspettano. Una riga sull'orologio dice a quali orologi intervals.icu manda gli allenamenti. Cosa invia l'interruttore, i due permessi che chiede e cosa fa spegnerlo sono su [scambiare i piani](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Mostrata solo mentre una fonte intervals.icu è collegata. La finestra parte da {{fact sync.activityDays}} giorni. Il cursore va solo più indietro, e mostra circa quante attività sono e un limite minimo di quanto ci vuole, perché intervals.icu limita quanto in fretta si possono chiedere.
