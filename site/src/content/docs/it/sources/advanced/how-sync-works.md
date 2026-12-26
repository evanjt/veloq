---
title: Come funziona la sincronizzazione
description: Cosa porta ogni fonte, fin dove arriva indietro, ogni quanto richiede di nuovo e cosa la ferma.
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Ogni fonte porta i suoi dati a modo suo. Nessuna ha bisogno di un server di Veloq: il telefono interroga la fonte e tiene la risposta.

## intervals.icu

Una sincronizzazione gira sul telefono e riferisce tramite uno stato che l'app legge. Ha dei passaggi, e ognuno è indipendente: se una richiesta fallisce, gli altri salvano comunque ciò che hanno ricevuto. Se il tuo accesso viene rifiutato, la sincronizzazione termina, perché nessun passaggio successivo potrebbe riuscire.

Il passaggio delle attività scarica di default gli ultimi {{fact sync.activityDays}} giorni, e se chiedi un intervallo più vecchio la finestra si allarga. Il benessere arriva in richieste da {{fact sync.wellnessDays}} giorni e risale fino alla tua attività salvata più vecchia.

Il passaggio del calendario legge {{fact sync.calendarDaysBack}} giorni indietro e {{fact sync.calendarDaysOn}} giorni avanti per intero a ogni sincronizzazione, così un abbinamento o una modifica fatti su intervals.icu arrivano al telefono. Una volta al giorno, o quando aggiorni il calendario, un indice più leggero dell'intero calendario trova gli eventi fuori da quella finestra. Un evento che non c'è più viene tenuto e non è più disegnato in avanti. Con **{{label planExchange.switch}}** acceso, un passaggio poi invia ciò che è dovuto e rilegge ciò che è cambiato. Vedi [scambiare i piani](../../exchanging-plans/).

Le cinque attività più recenti vengono preparate per prime, con il loro dettaglio, il tracciato e gli intervalli, così puoi aprirle senza rete appena compare la prima schermata.

### Quando una sincronizzazione aspetta

- Senza rete non viene inviato nulla. A richiedere di nuovo è il ritorno della connessione.
- Dopo un rifiuto del servizio, la sincronizzazione aspetta la fine del suo periodo di attesa.
- Quando una sincronizzazione ha esaurito la sua quota di richieste, un riavvio non la fa partire prima, perché si fermerebbe nello stesso punto. Un tira per aggiornare invece la fa partire.
- Un contenuto che il servizio dichiara inesistente, con un 404 o un 410, viene richiesto una volta a ogni avvio dell'app, non a ogni sincronizzazione.

## Garmin

Una chiave Garmin porta le attività sul telefono a passate. Una passata chiede le attività dal giorno fino a cui ha elencato l'ultima volta, e guarda {{fact garmin.overlapDays}} giorni più indietro, perché un'attività può essere caricata giorni dopo essere stata fatta. Un'attività che il telefono ha già non viene scaricata di nuovo.

La prima passata elenca {{fact garmin.firstWindowDays}} giorni. Dietro di essa, un recupero torna indietro un mese alla volta fino alla tua attività più vecchia. Tiene il mese che ha finito, quindi se l'app viene fermata la passata successiva riparte dal mese seguente, e un mese rimasto a metà viene elencato di nuovo saltando le attività già salvate.

Un'attività inserita a mano nell'app Garmin non ha nessun file da scaricare, quindi viene salvata dalla voce che Garmin elenca per lei: nome, sport, inizio, durata e distanza. Ogni passata legge anche il nome e lo sport che Garmin elenca per le attività che già hai, e segue un cambio di nome o di sport fatto lì, tranne per un nome o uno sport che hai modificato in Veloq. Un'attività eliminata su Garmin resta nella libreria, perché una passata non ne rimuove mai una solo perché manca da un elenco, e una modifica a un'attività più vecchia dei giorni che una passata elenca non viene seguita.

Una passata si ferma quando cinque download di fila falliscono, perché a quel punto Garmin risponde con errori. Un'attività il cui originale non si scarica mai o non si decodifica mai viene ritentata nelle passate successive e abbandonata dopo {{fact garmin.skipsToGiveUp}}. Quando Garmin rifiuta una richiesta, la passata aspetta la fine dell'attesa e prosegue.

Con **{{label experimental.garminBackgroundCheck.title}}** attivo, le notifiche attive e una chiave Garmin presente, un risveglio in background esegue un controllo più leggero al posto di una passata. Elenca solo gli ultimi giorni locali di Garmin, scarica l'originale di ogni attività che la libreria non ha e che è ancora una novità, la salva e la annuncia. Non fa nessun recupero all'indietro, non chiede il benessere e non sposta né il segnalibro, né il cursore del recupero, né il conteggio delle passate fallite di un'attività, quindi la prossima passata completa trova le stesse attività già presenti e prosegue da dove era. Un controllo che incontra l'attesa imposta da Garmin non invia nulla.

Il benessere arriva da Garmin qualunque altra fonte serva la libreria. Ogni passata richiede di nuovo gli ultimi {{fact garmin.wellnessTrailingDays}} giorni, perché Garmin completa l'HRV e il sonno di una notte la mattina dopo. Ogni passata va anche un anno più indietro, finché due anni di fila rispondono vuoti o si raggiunge il giorno della tua attività più vecchia. Quale fonte mostra un giorno si decide a parte, in [quale cifra vince](../which-figure-wins/).

## File importati

Un file non ha un'origine a monte, quindi non c'è nulla da sincronizzare: un file viene salvato quando lo importi.

## Registrazioni in uscita

Un'attività che registri può essere inviata a intervals.icu. Viene messa in coda, e un caricamento fallito viene ritentato da solo. L'attesa raddoppia a ogni tentativo partendo da una base di {{fact uploads.firstRetrySeconds}} secondi, e ha un tetto di {{fact uploads.longestWaitMinutes}} minuti. Dopo {{fact uploads.automaticRetries}} tentativi automatici viene messa da parte come fallita e aspetta te. Un caricamento fallito non fa mai perdere la registrazione.

## Rimuovere una fonte

Rimuovere una fonte le impedisce di aggiungere altro. Non elimina ciò che ha portato: le attività e le cifre restano nella libreria, e riaggiungere la fonte riusa la stessa riga. Anche le sue ultime soglie, il peso e i dettagli del profilo restano salvati, e rispondono solo quando nessuna fonte collegata e nessun giorno di benessere dà quella cifra. Riaggiungere la fonte le riporta al primo posto.
