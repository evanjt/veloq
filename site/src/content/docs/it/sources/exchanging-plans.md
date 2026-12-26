---
title: Scambiare i piani con intervals.icu
description: Cosa riceve Veloq dal tuo calendario intervals.icu, cosa puoi cambiare lì, cosa viene inviato, cosa resta in Veloq e cosa va perso.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Un account intervals.icu ha un calendario. Veloq lo legge tutto, lo tiene sul telefono e lo mostra accanto al tuo piano. Inviare le tue voci a quel calendario è un passo separato, è spento, e nulla lascia il telefono per il calendario finché non lo accendi.

## Cosa viene ricevuto

Ogni evento del calendario viene ricevuto, di ogni tipo, e viene conservato per intero. Una sincronizzazione normale legge per intero {{fact sync.calendarDaysBack}} giorni indietro e {{fact sync.calendarDaysOn}} giorni avanti. Una volta al giorno legge anche un indice dell'intero calendario, così un evento di qualsiasi anno viene tenuto. Un evento sparito da intervals.icu smette di essere mostrato in avanti, e Veloq ne conserva il contenuto. In un giorno passato con un'attività viene ancora mostrato, segnato **{{label activity.places.status.goneUndated}}**.

La ricezione è la stessa con l'interruttore acceso o spento, e non scrive nulla su intervals.icu.

## Cosa diventa ogni tipo

| Su intervals.icu | In Veloq | Si cambia qui | Inviato da Veloq |
|---|---|---|---|
| Allenamento | Seduta | Sì | Sì |
| Gara A, B o C | Gara, con la sua lettera | Sì, anche la lettera | Sì |
| Nota | Nota sui suoi giorni, o la nota della settimana | Parole e giorni | Sì |
| Vacanza | Tempo di assenza sui suoi giorni | Parole e giorni | Sì |
| Malato, infortunato | Segnato come malattia o infortunio, bloccato | No | Mai |
| Obiettivo | Accanto a pianificato e fatto | No | Mai |
| Inizio stagione, piano | Segnaposto, e il nome del piano sulle sue settimane | No | Mai |
| Impostazioni di fitness e soglie | Una riga sul giorno | No | Mai |
| Qualsiasi altro tipo | Il suo nome e i suoi giorni | No | Mai |

Un tipo segnato "Mai" viene tenuto come ricevuto e non viene alterato da un invio. Tutto ciò che Veloq non conosce viene tenuto e non mostrato.

## Cosa puoi cambiare su un evento ricevuto

Su un evento ricevuto, **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** e **{{label weekPlan.standInHide}}** cambiano solo Veloq. L'originale viene conservato, e **{{label weekPlan.standInOriginal}}** lo rimette. Queste scelte sono salvate sul telefono e stanno nei tuoi backup.

Con l'interruttore acceso, una modifica a un evento ricevuto può anche andare a intervals.icu. Vengono inviati solo i campi che hai cambiato, e solo dove intervals.icu ti lascia cambiarli:

| Evento | Spostare | Nome | Parole, passi, durata | Eliminare |
|---|---|---|---|---|
| Creato da Veloq | Sì | Sì | Sì | Sì |
| Tuo, creato su intervals.icu | Sì | Sì | Sì | Chiede prima |
| Creato da qualcun altro, non bloccato | Sì | Chiede prima | Chiede prima | Chiede prima |
| Bloccato lì | No | No | No | No |
| Obiettivi, stagione, piano, impostazioni, malattia o infortunio | No | No | No | No |

Dove un invio non è permesso, la modifica resta in Veloq e il foglio del giorno dice perché, per esempio **{{label planExchange.line.locked}}**.

Eliminare un evento ricevuto su intervals.icu chiede prima e dice che lì non si può rimettere a posto. L'eliminazione viene inviata {{fact plan.exchangeUndoSeconds}} secondi dopo il tocco, quindi Annulla resta disponibile fino ad allora. Se usi Annulla dopo l'invio, la voce torna in Veloq e va di nuovo a intervals.icu come nuovo evento.

## Cosa resta in Veloq

- Una voce che segni come solo Veloq.
- Un obiettivo, e un tempo di assenza che non ha ancora una fine.
- Una voce senza giorno.
- Una voce passata che non era spuntata quando l'interruttore è stato acceso.
- Qualsiasi cosa tu abbia cambiato in Veloq mentre l'interruttore era spento, finché non la spunti o la invii dal suo foglio del giorno.
- Una modifica a un evento ricevuto, o un abbinamento, che intervals.icu non accetta.

## Accenderlo

L'interruttore è **{{label planExchange.switch}}** nel gruppo **{{label planExchange.group}}** di **{{label planReminder.pageTitle}}**, e compare solo con un account intervals.icu.

{{walk settings-plan-exchange}}

Accenderlo apre un elenco intitolato **{{label planExchange.listTitle}}**. Contiene ogni voce che non ha ancora un evento su intervals.icu, ognuna con una casella. Le voci passate, quelle cambiate mentre l'interruttore era spento e gli abbinamenti fatti prima di oggi sono raccolti sotto una riga ciascuno, senza spunta. Una voce già su intervals.icu, come dopo un ripristino, viene unita al suo evento e confrontata, e viene contata in una riga.

Per ogni voce vengono inviati il giorno, lo sport, le parole, la durata, la distanza, i passi e la nota. Chiunque possa vedere quel calendario su intervals.icu li vede. Al massimo {{fact plan.exchangeDayLimit}} voci vanno in un giorno. Quelle oltre vengono rifiutate, con il motivo sulla voce.

### I due permessi

**{{label planExchange.continue}}** apre una pagina su intervals.icu che chiede due permessi insieme.

| Permesso | A cosa serve | Se rifiutato |
|---|---|---|
| Scrittura del calendario | Inviare le tue voci e le tue modifiche | L'interruttore resta spento, con una riga che dice perché. Non viene inviato nulla |
| Scrittura delle attività | Inviare gli abbinamenti, cioè quale attività ha risposto a quale voce | Le voci partono comunque. Gli abbinamenti restano in Veloq, e **{{label planExchange.allow}}** chiede di nuovo |

L'accesso chiede solo la lettura. Una chiave API personale ha già entrambi i permessi e non mostra nessuna pagina. Un accesso non chiede mai meno di quanto il telefono abbia già.

## Abbinamenti

Un abbinamento è una tua dichiarazione che un'attività ha risposto a una voce. Viene inviato solo quando la voce è su intervals.icu e c'è anche l'attività. Un abbinamento fatto prima dell'interruttore, o ripristinato, viene inviato solo se l'hai spuntato nell'elenco. Uno che intervals.icu ha già impostato in modo diverso non viene mai sostituito. Un abbinamento che rimuovi in Veloq non viene rimosso su intervals.icu, e resta rimosso in Veloq.

## Quando cambiano entrambe le parti

- I campi diversi vengono uniti. Una modifica su intervals.icu a un campo che non hai toccato viene presa, e i campi che hai cambiato vengono inviati.
- Una voce passata, abbinata o bloccata non viene mai cambiata da un passaggio. Il suo foglio del giorno dice che è cambiata su intervals.icu e offre **{{label planExchange.useTheirs}}**.
- Quando entrambe le parti hanno cambiato lo stesso campo, Veloq invia il tuo e tiene da parte il loro. Il foglio del giorno li mostra entrambi, e **{{label planExchange.useTheirs}}** o **{{label planExchange.keepMine}}** risponde.
- Le parole che non si possono dividere di nuovo in una nota e dei passi byte per byte non vengono mai ricostruite. Vengono tenute intere.
- Dove intervals.icu calcola un campo da sé, come una durata dai passi a tempo, Veloq non invia il campo e non lo riprende indietro.

## Quando un evento è sparito da intervals.icu

Una voce il cui evento è stato eliminato lì mantiene il suo posto in Veloq e dice **{{label planExchange.line.removedThere}}**. Non viene inviata di nuovo a meno che tu non scelga **{{label planExchange.sendAgain}}**. Più di {{fact plan.exchangeBrake}} eventi trovati spariti in un passaggio fermano il passaggio per quegli eventi. Non viene applicato nulla, e una voce nel pannello delle notifiche chiede. Un'eliminazione fatta da te viene contata a parte e non viene mai fermata.

## Spegnerlo

Spegnere l'interruttore ferma ogni invio. Veloq chiede cosa fare con ciò che ha inviato:

- **Lasciali lì.** Gli eventi restano su intervals.icu. Ogni collegamento resta fermo, quindi riaccendere l'interruttore li unisce e li confronta e non invia nulla due volte.
- **Rimuovi quelli aggiunti da Veloq.** Veloq elimina quegli eventi per id e nient'altro, poi si spegne. Gli eventi creati altrove non vengono mai toccati. La riga di stato conta alla rovescia quanti ne restano da rimuovere. Ogni voce resta in Veloq in entrambi i casi.

## Dopo un ripristino

L'interruttore è spento dopo un ripristino, su una nuova libreria e con un altro account. Nomina l'account a cui invia, e un backup non è un account. I collegamenti tornano non confermati e senza risposta, quindi il primo passaggio dopo un ripristino non invia nulla e non cambia nessun evento. Riaccendi l'interruttore per scegliere cosa parte.

## Cosa va perso

| Voce | Su intervals.icu |
|---|---|
| Passi con un obiettivo di frequenza cardiaca in battiti al minuto | Una percentuale della frequenza cardiaca di soglia dove ne è salvata una, altrimenti il passo parte senza obiettivo |
| Un obiettivo in unità che intervals.icu non legge | Il passo parte senza |
| Un passo che aspetta una pressione | Parole |
| Un allenamento di forza | Le sue serie come parole. In Veloq restano serie |
| Il tempo obiettivo di una gara | Una riga nella descrizione |
| Una durata scritta accanto a passi a tempo, o una distanza accanto a passi a tempo | Non inviata. intervals.icu la calcola dai passi |
| Una riga di nota che si legge come un passo | Inviata con un punto elenco, così resta parole |

In Veloq non va perso nulla. La voce tiene ogni campo, e il suo foglio del giorno nomina ciò che non è passato.

## L'unica cosa inviata con l'interruttore spento

Una registrazione avviata da un allenamento ricevuto invia il numero di quell'allenamento con il suo caricamento, così intervals.icu può abbinare i due. È l'unica scrittura, non richiede nessun nuovo permesso, ed era uguale nella 0.4.1.

L'[informativa sulla privacy](/privacy/) dice lo stesso su cosa lascia il telefono. Per le voci in sé, vedi [la schermata Piano](../../fitness/the-plan-screen/).
