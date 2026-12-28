---
title: Lavori in background
description: Cosa elenca la schermata dei lavori in background, cosa mostra la pagina di un lavoro e cosa dice il dettaglio di un'esecuzione su come è finita.
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Di rado devi fare qualcosa. Veloq svolge del lavoro senza che glielo chieda: recupera le nuove attività, scarica le letture che mancano, trova le tue sezioni e scrive i back-up. La schermata dei lavori in background ti dice se qualcosa richiede te, poi cosa è in corso e cosa aspetta.

## Aprire la schermata

Il simbolo dei lavori in background sta nella barra del titolo di Home, Fitness, Insights, Map e Settings. Premilo e la barra che ne esce apre la schermata.

## Il titolo

La schermata si apre con una sola riga. **{{label backgroundJobs.headlineNothing}}** significa che nessun lavoro aspetta te. Altrimenti si legge, per esempio, "1 job needs you". Sotto, una seconda riga conta cosa è in corso e cosa aspetta, per esempio "2 running, 3 waiting".

{{walk background-jobs}}

## Cosa ti chiede ogni blocco

- **{{label backgroundJobs.needsYou}}**: un lavoro che si è fermato prima del tempo, uno bloccato perché una chiave Garmin è stata rifiutata, oppure lo scambio automatico di Garmin dopo che si è spento da solo. Aprilo e usa il comando che offre. Nient'altro nella schermata ti chiede di agire.
- **{{label backgroundJobs.runningNow}}**: lavori in corso adesso, con una barra e un conteggio. Non richiedono nulla da te.
- **{{label backgroundJobs.waitingBlock}}**: lavori con del lavoro dovuto che ripartono da soli, quando la quota giornaliera di richieste si azzera, quando torni online o quando un altro lavoro finisce. Ogni riga dice cosa aspetta.
- **{{label backgroundJobs.recent}}**: le ultime tre esecuzioni che hanno aggiunto, cambiato o rimosso qualcosa. Premendone una si apre quell'esecuzione.

Un lavoro compare in un solo blocco. Un lavoro che hai messo in pausa riporta **{{label backgroundJobs.row.paused}}** e sta sotto All jobs finché non lo riprendi.

## Tutti i lavori

**{{label backgroundJobs.allJobs}}** parte chiuso. Aprilo per vedere ogni altro lavoro, nei gruppi **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** e **{{label backgroundJobs.group.backupsAndExports}}**. Ogni riga dice quando il lavoro è stato eseguito l'ultima volta, oppure "{{label backgroundJobs.notNeededYet}}" quando non ha avuto nulla da fare. Molti lavori restano a riposo per sempre. Un lavoro per una funzione che non usi non parte mai.

## Dopo un aggiornamento o un ripristino

Due lavori in **{{label backgroundJobs.group.libraryUpkeep}}** hanno da fare solo quando un aggiornamento o un ripristino ne lascia qualcuno. Il resto del tempo riposano.

| Lavoro | Cosa fa |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Calcola i migliori sforzi, i tempi nelle zone, le cifre delle curve e la linea sulla mappa delle attività salvate prima che Veloq le conservasse, partendo da ciò che è già sul tuo telefono. La sua barra conta le attività. **{{label backgroundJobs.controls.runNow}}** lo avvia subito. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Porta il resto della tua libreria dopo una ricostruzione. La sincronizzazione, la ricerca delle sezioni e i download lo aspettano, e le loro righe lo nominano. Non si può fermare, altrimenti scaricherebbero di nuovo ciò che sta portando. |

## La pagina di un lavoro

Premendo una riga si apre la pagina di quel lavoro. Dice a cosa serve il lavoro, poi mostra:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: la sezione Source nomina il servizio da cui il lavoro prende i dati: intervals.icu, Garmin, il server delle tessere della mappa o i posti che hai scelto per i back-up. Un lavoro che non chiede a nessun servizio riporta "{{label backgroundJobs.page.source.thisDevice}}". La sincronizzazione, i download delle letture e dell'altitudine e il nuovo recupero riportano anche "{{label backgroundJobs.page.source.weather}}". Il meteo arriva dentro i dati dell'attività che intervals.icu manda già. Nessun lavoro lo cerca.
- **{{label backgroundJobs.page.progress}}**: quante attività sono fatte sul totale e, mentre è in corso, il ritmo e il tempo che resta.
- **{{label backgroundJobs.page.limits}}**: la quota giornaliera di richieste a intervals.icu che il lavoro ha usato e quando si azzera, un blocco quando il server o il limite di richieste lo ha fermato e il lavoro dietro cui aspetta.
- **{{label backgroundJobs.errors.title}}**: cosa è andato storto, raggruppato per motivo con un conteggio. Premendo un motivo si aprono le attività che sono fallite per quello.
- **{{label backgroundJobs.page.runs}}**: le esecuzioni più recenti, ognuna con quando è partita, cosa ha fatto, come è finita e quanto è durata. **{{label backgroundJobs.page.olderRuns}}** porta quelle precedenti.

Un'attesa si dice una volta sola, sotto il titolo, per esempio "Today's downloads are used up by other activity data, resumes 11:18". **{{label backgroundJobs.page.limits}}** tiene la quota usata e quando si azzera, e un comando che non si può usare dà il suo motivo.

**{{label backgroundJobs.jobTitle.originalFiles}}** dice perché esiste: dalla versione 0.5 Veloq tiene sul telefono il file originale di ogni attività, così la tua libreria è tua da salvare. I file arrivano pochi alla volta in background e nient'altro li aspetta.

### Lasciare in pace un'attività fallita

Alcune attività non si scaricheranno mai: il server le rifiuta ogni volta, o il file non si può leggere. Nei download di tracce, letture, altitudine e file originali, ogni attività in un elenco di errori ha **{{label backgroundJobs.errors.leaveAlone}}**. Il lavoro smette allora di chiederla e di contarla come errore, e **{{label backgroundJobs.controls.retryFailed}}** la lascia fuori. Non viene eliminato nulla.

Le attività lasciate in pace sono contate in fondo agli errori. Premendo quella riga le elenchi, ognuna con **{{label backgroundJobs.errors.askAgain}}**, che la rimette tra gli errori. Una nuova versione dell'attività su intervals.icu la rimette da sola.

Il recupero da Garmin offre Pause e Cancel run mentre è in corso. Una pausa dura finché non riprendi e Resume riparte dal mese raggiunto dal recupero. Cancel run chiude il passaggio e non lascia nulla in sospeso. Quando Garmin rifiuta la chiave, la pagina offre un link alla pagina Garmin, dove la chiave si sostituisce.

**{{label backgroundJobs.jobTitle.garminSwap}}** ha una riga sotto **{{label backgroundJobs.group.syncAndDownloads}}** solo mentre l'aggiornamento Garmin è scelto nelle funzioni sperimentali. **{{label backgroundJobs.controls.pause}}** e **{{label backgroundJobs.controls.resume}}** spengono e accendono lo scambio automatico, lo stesso interruttore della pagina Garmin, e **{{label backgroundJobs.controls.runNow}}** controlla subito le ultime 48 ore di importazioni Garmin. Quando Garmin o intervals.icu rifiuta uno scambio, l'interruttore si spegne da solo, la riga passa a **{{label backgroundJobs.needsYou}}** e la sua pagina dice perché. Resume lo riaccende.

Cosa fa ogni comando:

- **{{label backgroundJobs.controls.pause}}** impedisce al lavoro di chiedere altro finché non lo riprendi.
- **{{label backgroundJobs.controls.resume}}** riparte da dove si era fermato.
- **{{label backgroundJobs.controls.runNow}}** avvia il lavoro subito invece di aspettare il suo turno. Si offre anche dopo un annullamento, sulla ricostruzione, sulla mappa offline e sui caricamenti delle registrazioni.
- **{{label backgroundJobs.controls.cancelRun}}** chiude l'esecuzione al prossimo punto sicuro. Cosa si perde annullando dipende dal lavoro. Una ricerca di sezioni annullata scarta il lavoro fatto fino a quel punto, un back-up annullato scarta il file in scrittura, una ricostruzione annullata aspetta finché non premi **{{label backgroundJobs.controls.runNow}}** o il prossimo avvio, e un'importazione annullata tiene ciò che è già salvato.
- **{{label backgroundJobs.controls.slowerPace}}** riporta il recupero di un aggiornamento al ritmo più lento, che resta dentro la quota giornaliera.
- **{{label backgroundJobs.controls.retryFailed}}** richiede le attività su cui il lavoro ha rinunciato.
- **{{label backgroundJobs.controls.downloadMoreToday}}** lascia che il lavoro dei file originali attinga a ciò che resta delle richieste di oggi, oltre la sua quota giornaliera abituale, e avvia subito un passaggio. La riga sotto dice quante ne usa in più. Quando oggi non c'è spazio è in grigio, con l'ora in cui il giorno si azzera. Sta nella pagina dei file originali e sotto Catching up in Backup & restore.

Un comando che non si può usare dice perché: il lavoro aspetta dietro un altro, la corrispondenza dei percorsi è spenta, non c'è nulla da fare, sei offline o disconnesso, oppure un blocco dura fino a un'ora che indica.

{{walk background-job-page}}

## Il back-up

Il lavoro di back-up è in corso mentre Veloq scrive il file di back-up sul tuo telefono e mentre ne invia una copia a ogni destinazione. Scrivere il file non è la fine. Una destinazione che non ha ricevuto la sua copia impedisce al lavoro di risultare concluso:

- Finché una copia è ancora dovuta, il lavoro aspetta e la prossima sincronizzazione, il prossimo avvio o la prossima riconnessione la rimanda. Offline, aspetta la connessione.
- Una destinazione che rifiuta l'accesso, è piena o non è raggiungibile nella sua cartella o nel suo percorso richiede te subito. Il lavoro passa al blocco needs you e nomina quella destinazione.
- Una destinazione che non ha risposto richiede te solo dopo tre giorni di insuccessi, così una notte offline non diventa mai rossa. La schermata Backup & restore dà la stessa risposta.

Nella pagina del back-up, **{{label backgroundJobs.page.destinations}}** elenca ogni destinazione. Una che ha preso la sua copia riporta sent, con l'ora. Una a cui è dovuta una copia riporta owed since una data, con **{{label backgroundJobs.page.sendAgain}}**, che ritenta le copie dovute. **{{label backgroundJobs.page.backupSettings}}** apre le impostazioni del back-up, dove scegli le destinazioni.

Cancel run ferma anche l'invio, una volta finita la destinazione in corso. Le destinazioni non raggiunte devono ancora la loro copia.

## Il dettaglio di un'esecuzione

Premendo un'esecuzione si apre il suo dettaglio:

- **{{label backgroundJobs.run.why}}**: il motivo per cui l'esecuzione è finita, e cosa ha lasciato a un'esecuzione successiva, oppure che non ha lasciato nulla.
- **{{label backgroundJobs.run.when}}**: quando è partita e finita, e quanto è durata.
- **{{label backgroundJobs.run.counts}}**: cosa ha preso in carico, aggiunto, cambiato, ritirato e fallito, ognuno nell'unità che il lavoro conta, come attività, sezioni, tessere o file. Un conteggio che il lavoro non misura non compare. Una ricostruzione i cui conteggi aspettano l'altitudine mostra **{{label backgroundJobs.run.countsOwed}}** al loro posto, finché il download non è finito.

- **{{label backgroundJobs.run.size}}**: per un lavoro che procede a parti, la **{{label backgroundJobs.run.partLabel}}** che ha preso (il registro, le attività o il benessere di un back-up, il terreno o il rilievo di una mappa offline) e i **{{label backgroundJobs.run.bytes}}**, in unità decimali. La riga dell'esecuzione nella pagina del lavoro mostra gli stessi due su una riga. Un'esecuzione precedente a quando Veloq li ha conservati non ne mostra nessuno.
- **{{label backgroundJobs.run.phases}}**: per un'esecuzione che ha cronometrato i suoi passaggi, ogni passaggio nell'ordine in cui è andato con il tempo che ha preso. Un passaggio sotto il secondo lo dice.

Una sincronizzazione nomina le attività che ha aggiunto e cambiato, conta come ritirate quelle che sono sparite da intervals.icu e lascia un'esecuzione anche quando ha solo rimosso. Le attività rimosse sono nominate nella cronologia dell'attività stessa.

Sotto i conteggi, l'esecuzione nomina ciò che ha toccato, un gruppo per ogni tipo di cosa e per ciò che ne ha fatto. **{{label backgroundJobs.run.groups.trigger}}** nomina le attività che l'hanno fatta partire. Le sezioni e i percorsi che ha formato, ritagliato di nuovo, unito o sciolto vengono dalle loro cronologie, quindi una sezione che hai ritagliato a mano nello stesso secondo resta tua e non è elencata come dell'esecuzione. Ogni gruppo dà il suo conteggio completo e le prime 50, e **{{label backgroundJobs.run.showMore}}** porta il resto.

Premendo una sezione si apre proprio quel cambiamento nella cronologia della sezione, e funziona anche per una sezione che non c'è più. Un percorso, un'attività e una registrazione aprono le proprie pagine. Un'attività rimossa nel frattempo è elencata per nome e non apre nulla.

Gli errori di un'importazione nominano il motivo del file stesso: non è un'attività, un percorso, cambiato dopo la scansione, escluso, non decodificato, cifrato, troppo grande o un formato non supportato. Un'esecuzione che ha toccato un'importazione apre le voci di quell'importazione.

Ciò che è fallito è l'elenco proprio dell'esecuzione: ogni elemento con il motivo per cui è fallito, ancora presente dopo che un'esecuzione successiva lo ha portato a termine. Un'esecuzione precedente al momento in cui Veloq ha iniziato a conservare ciò che ogni esecuzione toccava dice "{{label backgroundJobs.run.notListed}}" e mostra invece **{{label backgroundJobs.errors.title}}** ancora in sospeso di allora.

**{{label backgroundJobs.run.openJob}}** ti porta alla pagina del lavoro, dove ci sono i suoi comandi.

{{walk background-job-run}}

Un'esecuzione finisce in uno di questi modi:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, per una mappa offline.
- È fallita, con il motivo indicato.

Un'esecuzione registrata prima che Veloq conservasse la fine di ogni esecuzione dice "{{label backgroundJobs.run.end.unknown}}".

## Cosa ha trovato il controllo della libreria

La pagina del controllo della libreria si apre con una frase sull'ultimo controllo: quando è stato eseguito e se non ha trovato nulla di sbagliato, ha ricostruito un indice, ha trovato righe che violano le regole della libreria, ha trovato danni, oppure non ha potuto girare e riproverà. Gli indici ricostruiti e le righe riportate da SQLite stanno dietro **Technical details**.

Una ricostruzione della libreria che non ha potuto tenere alcune attività ha una riga in quella pagina. Toccala per elencare ciò che è andato perso, ogni attività per giorno, sport e fonte.

## Il registro completo

**{{label backgroundJobs.log.open}}**, l'ultima riga della schermata, apre tutto ciò che Veloq ha fatto, dal più recente e raggruppato per giorno. Un'esecuzione e le sezioni, i percorsi e le attività che ha cambiato formano una voce. Un cambiamento che nessuna esecuzione ha fatto sta da solo: una sezione che hai rinominato, un'attività che la tua fonte ha tolto. Anche gli avvisi per le nuove attività, i controlli Garmin, un file di libreria ricostruito, un aggiornamento dell'app, un back-up ripristinato e una cancellazione dei dati derivati hanno ciascuno una riga.

I chip in alto restringono a **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** o **{{label backgroundJobs.log.filter.problems}}**. Le esecuzioni che non hanno cambiato nulla e le cose minori restano fuori dai piedi finché non accendi **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** porta le voci precedenti a quelle mostrate.

Premendo una voce si apre ciò di cui parla: un'esecuzione apre il suo dettaglio, e una sezione, un percorso o un'attività apre la propria pagina. Una che la libreria non ha più è testo semplice e non apre nulla.

La pagina di un lavoro finisce con **{{label backgroundJobs.log.openJob}}**, che apre il registro solo sulle esecuzioni di quel lavoro.

In fondo c'è scritto quando inizia il registro. Il registro appartiene alla libreria su questo telefono e nessun back-up lo porta, quindi un back-up ripristinato lo fa ripartire. Uscire dall'account lo svuota.
