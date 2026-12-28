---
title: La schermata Piano
description: Una settimana del tuo piano accanto a ciò che hai fatto, come aprirla e come aggiungere alla settimana o copiarne un'altra.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Il piano di una settimana sta nella scheda Fitness come scheda **{{label weekPlan.title}}**. La schermata **{{label plan.title}}** è la stessa settimana a dimensione piena, con ciò che hai pianificato accanto a ciò che hai fatto.

## Come arrivarci

Due strade:

- **{{label plan.open}}**, in fondo alla scheda **{{label weekPlan.title}}**. Apre la settimana che la scheda sta mostrando, quindi porta prima la scheda su un'altra settimana e la schermata la segue.
- **{{label plan.title}}** nel menu in alto della scheda Fitness. Apre questa settimana.

{{walk fitness-plan}}

## Le tre cifre

In cima alla schermata, sotto le date della settimana:

- **{{label plan.planned}}** è il tempo pianificato sommato, con quante voci avevano un tempo da sommare (una didascalia sotto la cifra dice, per esempio, "3 su 4 con un tempo"). Una voce senza tempo conta comunque come voce, solo che non aggiunge nulla.
- **{{label plan.done}}** è il tempo di ogni attività della settimana, **{{label plan.allActivities}}**, pianificata o no.
- **{{label plan.target}}** è l'obiettivo della settimana. Un obiettivo di tempo per tutti gli sport si mostra come tempo. Qualsiasi altro insieme di obiettivi mostra quanti sono, e una settimana senza obiettivi mostra un trattino.

Un trattino in qualsiasi punto della schermata significa che nessuna fonte ha dato quella cifra. Veloq non la riempie con una stima.

## La nota della settimana

**{{label plan.weekNote}}** mostra la prima nota della settimana dal tuo piano, oppure un trattino quando non ce n'è.

## I giorni

Ogni giorno della settimana ha una riga, e un giorno con più voci ne ha più d'una. Una voce mostra il suo sport, il suo nome e due colonne, **{{label plan.columnPlanned}}** e **{{label plan.columnDone}}**. Toccane una per aprire il suo giorno.

Nel foglio del giorno, una voce la cui registrazione ha seguito i suoi passi ha anche una riga per ogni passo, pianificato accanto a fatto, con le parole del passo stesso. Un passo che la registrazione non ha raggiunto dice **{{label activityDetail.planSteps.notReached}}**. Niente viene valutato, spuntato o colorato.

Un giorno senza nulla di pianificato mostra un più. Toccalo per aggiungere una voce a quel giorno. Le voci senza giorno stanno sotto **{{label weekPlan.anyDay}}**, in fondo.

Quando il giorno di una voce è passato e nessuna attività è stata abbinata, la sua colonna del fatto mostra un trattino, che viene letto come **{{label plan.noActivityPaired}}**. Una voce ancora in arrivo non mostra ancora nulla lì.

Apri un giorno e ogni voce ottiene una piccola tabella, **{{label weekPlan.planned}}** a sinistra e **{{label weekPlan.done}}** a destra, senza differenza, percentuale o colore tra le due. Le righe sono **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** e **{{label metrics.trainingLoad}}**, poi una riga per ogni esercizio in una seduta di forza, con le serie che hai pianificato accanto alle serie che hai registrato. Una cifra che nessuna fonte ha dato è un trattino, mai una stima. Una voce senza nulla di pianificato perde la colonna del pianificato.

**{{label plan.otherActivities}}** conta ciò che hai fatto e che nessuna voce ha reclamato. Toccala per aprirle.

Una sessione aperta di questa settimana ha, accanto a **{{label weekPlan.start}}**, **{{label weekPlan.placesRow}}**. Apre le tue rotte e sezioni che partono entro 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, prima quella che si adatta meglio a quella sessione, al massimo dieci. Ogni riga è una riga sola: nome, lunghezza, quanto è lontana e perché si adatta, con la cifra pianificata accanto a quella del luogo. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** e **{{label weekPlan.placesClimbs}}** restringono l'elenco alle sezioni di quel tipo. Aprire il foglio non chiede mai la tua posizione. Usa una posizione che il telefono ha già, altrimenti guarda intorno a dove di solito parti, e dice quale. **{{label weekPlan.placesNearMe}}** compare quando non è stata usata nessuna posizione, e il suo tocco è l'unico che può chiederla. **{{label weekPlan.startHere}}** su una riga di rotta apre Registra per quella sessione con la rotta già seguita, e l'elenco delle rotte di Registra si apre poi con **{{label recording.routeOverlay.fitsPlan}}**. Una riga di sezione non ha quel pulsante, perché una sezione non si segue sul telefono.

Hai deciso martedì dove fare le salite di sabato? **{{label weekPlan.placeChoose}}** su una riga tiene quella rotta o sezione sulla sessione, e il foglio del giorno mostra poi il suo nome dove c'era **{{label weekPlan.placesRow}}**. **{{label weekPlan.start}}** su una sessione con una rotta scelta apre Registra con quella rotta già seguita. La riga scelta dice **{{label weekPlan.placeClear}}**, che toglie la scelta. Ogni modifica ha un Annulla. La scelta fa parte del tuo piano, quindi va in ogni back-up e torna con un ripristino. Una sezione ritirata dopo, o una rotta raggruppata altrove, smette semplicemente di comparire, e riappare se il rilevamento la riporta.

## Le gare

Una gara porta la sua lettera a parole: **{{label weekPlan.raceNoLetter}}**, poi A, B o C, nella settimana, nel suo giorno e in Settimane. Una gara senza lettera dice solo **{{label weekPlan.raceNoLetter}}**.

Tocca una gara per aprire il suo foglio, invece del suo giorno. Fa il conto alla rovescia fino alla linea di partenza dal tuo oggi: un numero di giorni davanti, **{{label plan.race.today}}** nel giorno stesso e **{{label plan.race.past}}** quando è passata. Sotto stanno **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** e **{{label plan.race.finish}}**, ognuno col suo posto tenuto da un trattino finché non c'è qualcosa da mostrare, e la tua nota quando ne hai scritta una.

**{{label plan.race.finish}}** è il tempo sull'orologio delle attività abbinate alla gara, soste comprese. Una gara fatta a parti, per esempio un nuoto, una frazione in bici e una corsa, somma le sue frazioni e le elenca una per una sotto **{{label plan.race.legs}}**. Se una frazione non ha un tempo sull'orologio, il tempo d'arrivo resta vuoto invece di essere indovinato.

Dal foglio:

- **{{label weekPlan.start}}** comincia a registrarla, su una gara di questa settimana con nulla ancora abbinato.
- **{{label weekPlan.chooseActivity}}** le abbina un'attività che hai già fatto.
- **{{label weekPlan.edit}}** apre nell'editor una gara tua. Una gara di una fonte si cambia solo lì.
- **{{label plan.race.weeksBefore}}** apre Settimane con la settimana della gara in fondo, così la preparazione sta sopra.

La prossima gara sta anche in testa all'elenco di Settimane. Toccala per aprire lo stesso foglio.

## Spostare e copiare una voce

Tieni premuta una voce tua per aprire il suo menu: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** e **{{label weekPlan.remove}}**. Un lettore di schermo elenca le stesse scelte come azioni sulla riga. Una voce arrivata da una fonte non ha menu. Un allenamento di intervals.icu si può comunque cambiare solo in Veloq dal suo giorno, come dice la prossima sezione.

**{{label weekPlan.pickDay}}** e **{{label weekPlan.copyTitle}}** aprono un foglio con una settimana da scorrere e i suoi giorni. Il foglio dice che cosa arriverà nel giorno, e quante copie sono nuove e quante corrispondono già a una voce che c'è, prima che tu confermi. Uno spostamento o una copia che riempirebbe troppo una settimana viene rifiutato per intero.

## Allenamenti da intervals.icu

Un allenamento che il tuo allenatore o un piano di allenamento ha messo su intervals.icu appartiene a intervals.icu, quindi Veloq non lo cambia lì. Apri il suo giorno e puoi comunque piegarlo alla settimana che stai davvero avendo, solo in Veloq:

- **{{label weekPlan.standInMove}}** lo mette in un altro giorno. Gli intervalli di giovedì possono diventare quelli di sabato.
- **{{label weekPlan.standInChange}}** ne cambia il nome, la durata, l'ora d'inizio o la descrizione.
- **{{label weekPlan.standInHide}}** lo toglie dalla settimana.

Sotto l'allenamento una riga dice cosa è successo, per esempio "Cambiato in Veloq. Su intervals.icu c'è ancora martedì." **{{label weekPlan.standInOriginal}}** toglie la tua modifica e mostra l'allenamento com'è su intervals.icu. Ognuna di queste azioni ha il suo Annulla, e un allenamento nascosto torna con quello.

Un allenamento cambiato conta una volta nelle cifre della settimana, nel giorno in cui l'hai messo. Uno nascosto non è in nessuna. La tua modifica è conservata in Veloq e nel suo backup. Finché il tuo piano non è tenuto allineato con intervals.icu, non viene mai inviata lì. La descrizione che vedi è quella dell'allenatore con sopra la tua modifica, mai una copia ridotta.

### Quando il tuo piano è tenuto allineato

Con **{{label planExchange.switch}}** attivo, nella pagina Piano di allenamento, i pulsanti dicono **{{label weekPlan.exchangeMove}}** e **{{label weekPlan.exchangeChange}}**, e la modifica va a intervals.icu oltre a comparire subito qui. Nascondere resta in Veloq.

Con l'interruttore attivo, il giorno di un allenamento ricevuto offre anche **{{label planExchange.deleteAction}}**. Chiede prima conferma, sotto **{{label planExchange.deleteTitle}}**, perché intervals.icu non può rimettere a posto un allenamento eliminato e qualcun altro potrebbe vederlo lì. **{{label planExchange.deleteConfirm}}** nasconde subito l'allenamento qui e mostra un Annulla per qualche secondo. Annulla entro quel tempo e non viene inviato nulla. Scaduto il tempo, Veloq elimina l'allenamento su intervals.icu, e qui resta nascosto per sempre. **{{label common.cancel}}** non scrive nulla.

Se intervals.icu rifiuta, l'allenamento resta sul tuo calendario, viene disegnato di nuovo qui e il pannello delle notifiche lo dice. Un allenamento che lì non c'era già più è semplicemente sparito.

Un'eliminazione ancora dovuta non è conservata in un backup.

Veloq rilegge l'evento subito prima di inviare e invia solo i campi che hai cambiato. Uno spostamento invia insieme il nuovo inizio e la nuova fine, dello stesso numero di giorni. Una ridenominazione invia il nome. Tag, colore, allegati e il resto della descrizione dell'allenatore restano come sono. Quando intervals.icu risponde con la tua modifica, l'allenamento si mostra com'è su intervals.icu.

Se qualcuno ha cambiato lo stesso campo su intervals.icu dopo la tua modifica, non viene inviato nulla. La riga sotto l'allenamento dice che è cambiato da entrambe le parti, e scegli tu **{{label planExchange.useTheirs}}** o **{{label planExchange.keepMine}}**. Un allenamento fatto da qualcun altro chiede prima che nome o descrizione cambino lì, dato che lo vede anche quella persona.

Alcune cose restano in Veloq, e la riga lo dice:

- Un allenamento che la sua fonte blocca. I pulsanti mantengono i loro nomi con la dicitura solo Veloq.
- Una modifica della descrizione quando la descrizione è cambiata su intervals.icu nel frattempo. Le tue altre modifiche partono comunque.
- I passi che hai sostituito, dato che su intervals.icu i passi vivono dentro la descrizione.
- Una modifica che intervals.icu rifiuta. Non viene ritentata finché non lo chiedi.

Una modifica fatta mentre l'allineamento era spento, o una tornata con un ripristino, non viene inviata da sola. Il suo giorno offre **{{label planExchange.sendChange}}**.

Se intervals.icu cambia poi l'allenamento, la riga sotto lo dice. Una registrazione iniziata da un allenamento cambiato non è collegata all'evento di intervals.icu, perché ciò che hai fatto non è più ciò che era pianificato.

I segni di malattia e infortunio sono mostrati come ricevuti e non si possono cambiare né nascondere.

## Quando la tua voce e una ricevuta sono la stessa seduta

Hai pianificato tu un allenamento e il tuo allenatore ha messo lo stesso allenamento su intervals.icu. Apri il giorno della tua voce e **{{label weekPlan.sameAsPick}}** elenca le sedute ricevute della settimana. Sceglines una e le due vengono disegnate come una sola: la tua voce, con sotto la riga "Uguale a nome della seduta su intervals.icu", che prende l'attività che ha risposto a una delle due. Non viene inviato nulla a intervals.icu e nessun testo si sposta.

**{{label weekPlan.notTheSame}}** ritira la parola, e le due voci vengono disegnate di nuovo. Ognuna ha il suo Annulla. La parola è conservata in Veloq e nel suo backup. I segni di malattia e infortunio non vengono mai offerti.

## Ripetere una seduta

Sotto **{{label weekPlan.more}}** nel foglio della voce, **{{label weekPlan.repeats}}** trasforma una seduta in una serie. Scegli **{{label weekPlan.repeatEveryWeek}}** o **{{label weekPlan.repeatEverySecond}}**, spunta gli eventuali giorni della settimana in più e imposta il numero di settimane. Il foglio dice quante voci aggiungerà e la data dell'ultima, e una ripetizione che riempirebbe troppo una settimana viene rifiutata per intero.

Ogni voce di una serie è a sé, con il suo allenamento, quindi cambiarne una non cambia mai le altre a meno che tu non lo chieda. Su una voce di una serie, **{{label weekPlan.scopeOne}}** è la scelta predefinita per una modifica, uno spostamento e una rimozione. **{{label weekPlan.scopeLater}}** raggiunge la voce e tutte le successive, e dice prima quante cambieranno. Le voci precedenti restano com'erano.

## Copiare una settimana

**{{label weekPlan.copy}}** prende le righe di una settimana precedente, ciò che hai davvero fatto in essa, oppure le sedute e le note datate che intervals.icu aveva pianificato per essa, e le aggiunge alla settimana sullo schermo. Scorri la settimana in cima al foglio per aggiungerle a un'altra settimana, il che copia le sedute e le note datate dell'intera settimana di origine. Una seduta pianificata si copia come la vedi qui, cambiata o nascosta in Veloq compreso, con il suo sport, nome, durata, distanza e giorno. I suoi passi non vengono copiati. Senza un account intervals.icu la scelta non viene offerta.

## Spostare una settimana

**{{label weekPlan.moveWeekTitle}}**, nel menu in alto, sposta tutto ciò che hai scritto nella settimana sullo schermo verso la settimana su cui passi, ma non le voci a cui un'attività ha già risposto.

## Tenere il piano allineato con intervals.icu

Con un account intervals.icu, la pagina **{{label planReminder.pageTitle}}** nelle Impostazioni ha un gruppo **{{label planExchange.group}}** con un solo interruttore, **{{label planExchange.switch}}**. È spento finché non lo accendi, e le tue voci restano in Veloq mentre è spento.

{{walk settings-plan-exchange}}

Accenderlo apre un elenco prima che venga inviato qualsiasi cosa, intitolato **{{label planExchange.listTitle}}**. Conta le voci che partiranno, e **{{label planExchange.all}}** spunta o cancella quelle in arrivo. Ogni voce ha la sua casella. Due tipi stanno ripiegati sotto una riga ciascuno, e **{{label planExchange.show}}** li apre e **{{label planExchange.fold}}** li richiude:

- Le voci passate, che partono senza spunta.
- Le voci cambiate mentre l'interruttore era spento, che partono senza spunta.

Se hai attività abbinate prima di oggi, una riga in più dice quante, e la sua casella decide se partono anche quegli abbinamenti. **{{label planExchange.continue}}** accende l'interruttore con ciò che è spuntato, e **{{label planExchange.notNow}}** lo lascia spento.

Ciò che viene inviato è il giorno, lo sport, le parole, la durata, la distanza, i passi e la nota di ogni voce. Chiunque possa vedere quel calendario su intervals.icu li vede. Gli obiettivi, il tempo di pausa e le voci senza giorno non vengono mai inviati. Una seduta già su intervals.icu non viene inviata due volte.

Servono due permessi su intervals.icu, chiesti insieme in una sola pagina: scrittura del calendario e scrittura delle attività. Senza la scrittura del calendario l'interruttore resta spento e la pagina lo dice, e non viene inviato nulla. Senza la scrittura delle attività le tue voci partono comunque, ma gli abbinamenti restano in Veloq, e **{{label planExchange.allow}}** chiede di nuovo il permesso. Una chiave API personale li ha già entrambi.

Sotto l'interruttore, una riga dice a che punto è: quando ha inviato l'ultima volta, quante voci aspettano, o quante sono già su intervals.icu mentre è spento. Spegnere l'interruttore ferma l'invio e lascia tutto ciò che è già su intervals.icu com'è.

### Ogni voce nel foglio del giorno

Apri un giorno e ognuna delle tue voci ha una riga che dice a che punto è:

- **{{label planExchange.line.onIntervals}}**: inviata e uguale da entrambe le parti.
- **{{label planExchange.line.waiting}}**: non ancora inviata.
- **{{label planExchange.line.changedHere}}**: cambiata in Veloq dopo l'invio. **{{label planExchange.sendChange}}** la invia.
- **{{label planExchange.line.changedOnBothBare}}**: cambiata da entrambe le parti, con la versione dell'altra parte mostrata. **{{label planExchange.useTheirs}}** prende la versione di intervals.icu, e **{{label planExchange.keepMine}}** tiene la tua e la invia.
- **{{label planExchange.line.removedThere}}**: tolta da intervals.icu. La voce resta in Veloq, e **{{label planExchange.sendAgain}}** la rimette lì.
- **{{label planExchange.line.refusedBare}}**: intervals.icu l'ha rifiutata, con il suo motivo quando l'ha dato. **{{label planExchange.sendChange}}** riprova.
- **{{label planExchange.line.stays}}**: non inviata, perché non era spuntata, con il motivo quando c'è: una voce passata, una voce senza giorno, un obiettivo, un tempo di pausa ancora in corso, oppure una che è solo in Veloq.

Qui nulla viene inviato a caso. Una voce parte solo dopo che hai acceso l'interruttore e l'hai spuntata, oppure l'hai creata dopo.

## Sistemare la settimana

**{{label plan.arrange.menu}}**, nel menu in alto, trasforma ognuna delle tue voci in una riga che puoi spostare. Trascina la sua maniglia su un altro giorno, tenendola vicino alla parte alta o bassa dello schermo per scorrere lì, oppure tocca le frecce su e giù per muoverla di un giorno alla volta. Con dimensioni di testo molto grandi la maniglia sparisce e le frecce restano. Le voci dal calendario di una fonte qui non si spostano.

**{{label plan.arrange.title}}** prende il posto della barra. Non viene scritto nulla finché non tocchi **{{label common.done}}**, che invia l'intera settimana come una sola modifica con un solo Annulla. **{{label common.cancel}}** e Indietro escono dalla modalità, e chiedono prima se hai spostato qualcosa. Se una voce è cambiata o è sparita mentre sistemavi, non si sposta nulla e il messaggio la nomina.

## Assegnare le settimane passate

**{{label weekPlan.assignTitle}}**, nel menu in alto della schermata, apre ogni seduta e gara passata a cui nessuna attività risponde, quattro settimane alla volta. **{{label weekPlan.assignLoadMore}}** va più indietro.

Dove esattamente un'attività dello stesso sport è stata fatta quel giorno e nessun'altra voce aperta di quello sport c'è, la riga la nomina. Ogni casella parte vuota, e nulla viene assegnato finché non la spunti e premi **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** spunta i suggerimenti e lascia il resto. Una riga con più attività tra cui scegliere dice **{{label weekPlan.assignChoose}}** e apre l'elenco. Una voce senza nulla di vicino viene lasciata fuori.

L'intero gruppo è una sola modifica con un solo Annulla. Se una voce o un'attività ha ricevuto risposta mentre la pagina era aperta, non viene assegnato nulla e la pagina dice quale.

## La barra

In fondo alla schermata, che resta ferma al cambiare della settimana:

- **{{label weekPlan.previousWeek}}** e **{{label weekPlan.nextWeek}}** scorrono una settimana alla volta.
- **{{label weekPlan.thisWeek}}** torna alla settimana corrente. È attenuato quando ci sei già.
- **{{label weekPlan.add}}** avvia una nuova voce.

Dopo una modifica, il menu in alto offre un Annulla per essa, che la rimette com'era.

## Allenamenti e piani salvati

**{{label planLibrary.title}}**, nel menu in alto, conserva ciò che pensi di riusare. Ha due elenchi.

**{{label planLibrary.workouts}}** contiene ogni allenamento salvato, di resistenza e di forza insieme, con quello usato per ultimo in cima. Toccane uno per aprire il suo costruttore. Tienilo premuto per rinominarlo, duplicarlo o eliminarlo. Cambiare un allenamento salvato non riscrive mai una settimana: ogni voce ha la sua copia. Quando voci in arrivo tengono ancora quello vecchio, Veloq offre di aggiornarle, e lascia stare le voci passate e quelle a cui è stato risposto.

**{{label planLibrary.addFromFile}}**, sotto gli allenamenti, legge un file di allenamento FIT, ZWO, MRC o ERG e lo mostra prima che venga scritto qualsiasi cosa: la barra dei passi, il numero di passi, lo sport e tutto ciò che il file diceva e che un allenamento a passi non può contenere, come i messaggi sullo schermo. Un file che non nomina nessuno sport ti chiede di scegliere una corsa, un giro in bici o un nuoto. Gli obiettivi in un file ZWO o MRC restano una percentuale del tuo FTP, e in un file ERG o in un file FIT in watt restano watt. **{{label planLibrary.addToDay}}** lo mette nel giorno che scegli, e **{{label weekPlan.saveForReuse}}** lo conserva tra i tuoi allenamenti salvati senza un giorno. Ognuna è una sola modifica con il suo Annulla. Un'attività registrata viene mandata a **{{label planLibrary.fileOpenImport}}**, e un file di forza all'importazione della forza. Un file oltre 512 KB o con più passi di quanti ne tenga un allenamento viene rifiutato con il motivo.

**{{label planLibrary.plans}}** contiene i tuoi piani salvati. Per farne uno, tocca **{{label plan.weeks.select}}** in Settimane, spunta le settimane e tocca **{{label planLibrary.saveAsPlan}}**. Un piano prende ciò che prende la copia di una settimana: sedute e note in un giorno. Gare, tempo di pausa, obiettivi, la nota della settimana, attività abbinate, collegamenti e ripetizioni restano fuori. Ogni allenamento entra per intero, così un piano resta com'era quando l'hai salvato, qualunque cosa succeda poi all'allenamento.

Un piano salvato si apre come le sue settimane, "Settimana 2 di 8", senza date. Modifica una voce con lo stesso foglio di qualsiasi altra voce. Questo cambia solo il piano, mai il tuo calendario.

**{{label planLibrary.beginPlan}}** chiede una cosa sola: partire un lunedì, oppure finire su una gara già nel tuo piano, così una preparazione di otto settimane per una mezza maratona finisce nella settimana della gara. Elenca ogni settimana che riempie, ciò che aggiunge e ciò che c'è già. Aggiunge soltanto. Una voce uguale a una già nella settimana viene lasciata fuori, e se una settimana sarebbe troppo piena non viene scritto nulla e la settimana viene nominata. L'intero piano si toglie con un solo Annulla.

Eliminare un piano salvato lascia le voci già aggiunte da esso. Veloq non include piani suoi.
