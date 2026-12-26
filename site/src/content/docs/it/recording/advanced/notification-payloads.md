---
title: Notifiche e cosa inviano
description: Quali notifiche può pubblicare Veloq, quali librerie possono averle, come si sceglie la frase di una notifica e cosa lascia il telefono per produrne una.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Una notifica di Veloq viene costruita sul telefono, dalla tua libreria, e il server che la consegna non vede mai cosa dice. Questa pagina elenca i tipi, chi può averle, come si sceglie una frase e cosa viaggia.

## I tipi

| Tipo                             | Quando                            | Serve l'interruttore di Veloq | Server coinvolto                               |
| -------------------------------- | --------------------------------- | ----------------------------- | ---------------------------------------------- |
| Nuova attività                   | Arriva un'attività                | Sì                            | Con OAuth di intervals.icu, sì. Con Garmin, no |
| Registrazione in corso           | Stai registrando                  | Solo il permesso del telefono | No                                             |
| Registrazione interrotta         | Android ha chiuso l'app a metà uscita | Solo il permesso del telefono | No                                         |
| Recupero finito                  | Finisce un recupero in un allenamento di forza | Solo il permesso del telefono | No                          |
| Un browser collegato chiede di connettersi | Un browser abbinato sveglia il telefono | Un suo flusso a parte | Sì, con un id opaco                     |

## Quali librerie possono avere le notifiche delle attività

- **intervals.icu con OAuth.** Il server avvisa il telefono, quindi il telefono può essere avvisato anche con Veloq chiuso.
- **Connessione Garmin.** Solo in locale: nessun token lascia il telefono. Il telefono annuncia un'attività quando la scarica lui stesso, cosa che fa mentre l'app è aperta. Non controlla quando è chiusa. Un'attività conta solo se è iniziata nelle ultime {{fact recording.pulledRideHours}} ore, perché il primo scaricamento arriva indietro di mesi e quelle attività sono storia, non notizie.
- **intervals.icu con chiave API personale.** Nessuna. L'app dice: "{{label notifications.settings.requiresOAuth}}"
- **Solo file.** Nessuna. "{{label notifications.settings.requiresRideSource}}"
- **Apple Salute, Health Connect.** Nessuna da soli. Accanto a una fonte che può notificare, anche un allenamento di salute delle ultime {{fact recording.pulledRideHours}} ore viene annunciato, quando un avvio o un ritorno nell'app lo legge.
- **Demo.** Nessuna.

## Attivarle

Apri **{{label navigation.settings}}**, poi **{{label notifications.settings.title}}** e scegli **{{label notifications.settings.enable}}**. Con una fonte che invia push, prima c'è l'informativa sulla privacy, che accetti con **{{label notifications.privacy.accept}}**, poi il telefono chiede il suo permesso. Altri cinque interruttori, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** e **{{label notifications.settings.strengthSession}}**, sono attivi di default.

## Come si sceglie la frase

Veloq scorre questo elenco per l'attività e usa la prima riga che vale. Una parola tra doppie graffe sta al posto di un nome o di un orario che Veloq compila.

1. Un record su un percorso con nome: "{{label notifications.activityBody.routePr}}", con di quanto più veloce quando lo si sa.
2. Un record su una sezione: "{{label notifications.activityBody.sectionPr}}".
3. Record su più sezioni: "{{label notifications.activityBody.sectionPrMany}}".
4. Un record su un percorso senza nome: "{{label notifications.activityBody.routePrUnnamed}}".
5. Un traguardo di forma fisica.
6. Più veloce del solito su un percorso con nome: "{{label notifications.activityBody.fasterOnRoute}}".
7. Più veloce del solito su alcune delle sue sezioni: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Più lento del solito su un percorso con nome, poi su una sezione con nome: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. Una sezione trovata dall'attività: "{{label notifications.activityBody.newSection}}".
10. Altrimenti il semplice "{{label notifications.activityRecorded.title}}" sopra il nome dell'attività.

Le righe da 1 a 4 richiedono **{{label notifications.settings.sectionPr}}** attivo, la riga 6 e il conteggio dei più veloci nella riga 7 richiedono **{{label notifications.settings.fasterThanUsual}}** attivo, la riga 8 e il conteggio dei più lenti nella riga 7 richiedono **{{label notifications.settings.slowerThanUsual}}** attivo, e la riga 9 richiede **{{label notifications.settings.newSection}}** attivo. Una riga il cui interruttore è spento viene saltata per passare alla successiva. La riga dei muscoli di un allenamento di forza richiede **{{label notifications.settings.strengthSession}}** attivo. Il solito su un percorso o una sezione è la mediana dei tre tentativi subito precedenti l'attività nella sua direzione, senza contarne nessuno più vecchio di {{fact routes.trendReachDays}} giorni rispetto all'attività, e il tempo dell'attività viene confrontato con essa. Con meno di tre tentativi così non c'è un solito, e nessuna riga che lo riguardi: uno scarto entro {{fact recording.notificationUsualDeadbandPercent}} % del solito, o sotto il secondo, non afferma nulla. La riga 7 richiede almeno una sezione più veloce su due o più, quindi "0 di 7" non viene mai scritto. Quando c'è spazio, lo stesso conteggio segue ogni altra riga, come in "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". Una sezione conta come trovata dall'attività quando il motore l'ha tagliata entro {{fact recording.newSectionMinutes}} minuti dall'arrivo dell'attività, e ogni altra attività che la percorre era arrivata almeno altrettanto prima. I titoli sono **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** e **{{label notifications.activityRecorded.title}}**. Il corpo è tagliato a {{fact recording.notificationBodyMax}} caratteri, perché è circa quanto mostra la schermata di blocco di Android prima di comprimere la riga, e il nome di un percorso o di una sezione al suo interno a {{fact recording.notificationPlaceMax}}, o meno quando il corpo altrimenti sforerebbe. Con il riconoscimento dei percorsi spento non ci sono righe di percorso né di sezione.

Un allenamento di forza dice **{{label notifications.activityBody.strengthMuscles}}** qualunque cosa dicano i due interruttori.

### Traguardi

- **FTP** conta quando è salita di almeno {{fact recording.notificationFtpWatts}} W (il valore predefinito, che si può cambiare) negli ultimi trenta giorni. Viene detto una volta, alla prima attività del giorno in cui l'aumento regge per la prima volta, così la seconda attività di un giorno non lo ripete.
- **Passo di corsa e di nuoto** contano nel giorno la cui lettura ha migliorato la tendenza, oltre la zona morta della tabella delle tendenze. Anche qui, solo la prima corsa o nuotata del giorno può portarlo.

### Un solo avviso per attività

Ogni attività avvisa una volta. Su Android, se Veloq trova qualcosa di nuovo, come un record scoperto dopo che la voce semplice era stata pubblicata, cambia la voce mentre è ancora nel tuo pannello, senza suono. Una voce identica non viene mai pubblicata due volte, quindi una voce che hai scartato non ritorna. Su iPhone, cosa fa una voce scartata quando salta fuori qualcosa di nuovo non è ancora stato verificato, quindi questa pagina non promette nulla in merito.

## Cosa lascia il telefono

{{diagram alert-is-posted}}

Per una libreria con le push, il telefono dà al server un **token push, la sua piattaforma, l'id dell'atleta e una chiave push**, una chiave casuale che il telefono crea una volta e tiene nella propria memoria sicura. Il server li conserva per {{fact recording.deviceTokenDays}} giorni, li rinnova una volta passata metà di quel tempo all'apertura dell'app, e tiene al massimo {{fact recording.devicesPerAthlete}} dispositivi per atleta.

Quando intervals.icu informa il server di un'attività, il server manda al telefono il nome dell'evento, l'id dell'atleta e l'id dell'attività, sigillati sotto la chiave push del telefono insieme all'ora di invio, e su iPhone anche il titolo e il corpo della riga semplice. Il messaggio passa da Expo, poi da Apple o Google, e loro vedono che è stato inviato un messaggio, la sua ora e la sua dimensione, ma non per chi è né per quale attività. La chiave ce l'ha il server, quindi gli id sono nascosti alle aziende che consegnano il messaggio e non al server. Un telefono con una versione che non mandava nessuna chiave riceve i campi non sigillati. Il server ricorda per qualche minuto un evento che ha gestito, così una ripetizione non viene inviata due volte. **La frase non è mai sul server.**

Il telefono apre da solo i campi sigillati. Un messaggio che non si apre con la sua chiave non viene preso in considerazione: Android non pubblica nulla, e un iPhone mostra la riga semplice del server senza aver scaricato nulla e senza nessuna attività da aprire. Una volta che il telefono ha aperto una push sigillata, una push che arriva con gli id non sigillati viene trattata allo stesso modo, perché chiunque abbia il token push e l'id dell'atleta potrebbe mandarne una. Vale finché il telefono non si registra di nuovo col server, così un server che ha perso la chiave non lascia il telefono muto.

- **iPhone.** Il server manda un semplice "Activity Recorded", e un'estensione di notifica sul telefono apre i campi sigillati e lo riscrive nella frase, cosa possibile anche dopo che hai chiuso l'app a forza. Se la riscrittura fallisce, resta la riga semplice. Un telefono riavviato e non ancora sbloccato non può leggere la sua chiave push, quindi mostra la riga semplice. Su un telefono senza accesso a Veloq la riga semplice viene pubblicata senza l'attività che nomina, così un tocco apre l'app e non un'attività che la libreria non ha.
- **Android.** Una push silenziosa sveglia un processo che costruisce il testo. Una registrazione fatta da una versione più vecchia, senza credenziale, riceve invece una push visibile. Dopo un arresto forzato, Android non consegna nulla finché l'app non viene riaperta.
- **Eventi di forma fisica, benessere, traguardi e impostazioni** si sincronizzano in silenzio e non mostrano nulla.
- **Disattivare le notifiche** rimuove il token. Se il server non è raggiungibile l'app lo dice, e la registrazione scade comunque dopo {{fact recording.deviceTokenDays}} giorni.

Il telefono chiede a Expo anche un token push. Veloq non ha ancora verificato da capo a fondo il lato iPhone, e un iPhone può mostrare due voci per un solo caricamento.
