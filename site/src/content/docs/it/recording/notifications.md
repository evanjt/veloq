---
title: Notifiche
description: I messaggi che Veloq può mandare, come attivarli e quali non hanno bisogno di nessun server.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq pubblica alcuni tipi di notifica. La maggior parte si può lasciare spenta e diverse non hanno affatto bisogno di noi.

## Attivare le notifiche delle attività

Apri **{{label navigation.settings}}**, poi **{{label notifications.settings.title}}** sotto **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Scegli **{{label notifications.settings.enable}}**. Con una fonte che invia notifiche push, prima arriva l'informativa sulla privacy e dopo il telefono chiede il proprio permesso. Altri sei interruttori, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** e **{{label notifications.settings.strengthSession}}**, scelgono quali scoperte meritano un messaggio. Un tipo spento ripiega sulla semplice voce dell'attività.

Più veloce e più lento del solito confrontano l'attività con i tre sforzi precedenti sullo stesso percorso o sulla stessa sezione, nella stessa direzione. Uno sforzo più vecchio di {{fact routes.trendReachDays}} giorni rispetto all'attività non viene contato, quindi un'attività dopo una lunga pausa, con meno di tre sforzi rimasti da confrontare, non manda nessun messaggio di questo tipo.

Le notifiche richiedono un accesso a intervals.icu fatto con OAuth, oppure una connessione Garmin. Una chiave API personale, una libreria fatta solo di file e la demo non ne hanno, e la schermata dice quale è il tuo caso.

## Quelle che non hanno bisogno di interruttori

Queste richiedono solo il permesso del telefono stesso e non coinvolgono nessun server:

- **Registrazione in corso.** La notifica Android, o la Live Activity dell'iPhone, mentre registri. Premila per tornare alla registrazione. Su Android un'attività ha Pause, Lap e Finish, e un allenamento di forza ha Finish, che lo ferma e apre il riepilogo.
- **Registrazione interrotta.** Se Android chiude Veloq durante un'attività, una notifica offre di riprenderla.
- **Recupero finito.** In un allenamento di forza, quando un recupero termina, con la serie successiva.
- **Pianificato oggi.** Il promemoria giornaliero del piano, spento finché non lo accendi con **{{label planReminder.switch}}** nella pagina **{{label planReminder.pageTitle}}**. Nomina le sedute e le gare pianificate per il giorno e non dice nulla in un giorno vuoto. Il telefono ne tiene i prossimi 14 giorni, quindi se non apri Veloq per 14 giorni si fermano finché non lo riapri. Arriva sotto **{{label planReminder.channelName}}**. Altro su [pianificare l'allenamento](../../fitness/planning/).

## Cosa viene inviato per crearne una

Per una notifica di attività, il token push del telefono, il tuo id atleta e una chiave generata dal telefono vengono conservati per un tempo limitato sul nostro server, e la notifica push porta il tipo di evento e gli id sigillati sotto quella chiave, mai la frase. Le aziende che la consegnano vedono che ne è stata inviata una, non per chi è né per quale attività. La frase viene costruita sul telefono dalla tua libreria. [Notifiche e cosa inviano](../advanced/notification-payloads/) è il resoconto completo.
