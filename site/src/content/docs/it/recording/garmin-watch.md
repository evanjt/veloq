---
title: L'orologio Garmin
description: Mettere la schermata di Veloq su un orologio Garmin, il piano che l'orologio tiene, seguire un allenamento passo per passo e cosa può fare invece un iPhone.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Un orologio Garmin può seguire il tuo piano con Veloq. La schermata di Veloq è un campo dati sulle schermate delle attività dell'orologio stesso, quindi Garmin registra l'attività come fa sempre. La parte di Veloq è il piano, i passi e le sezioni sullo schermo. Il collegamento richiede un telefono Android. Se hai un iPhone, salta a [Su un iPhone](#on-an-iphone).

Il lato forza dell'orologio, con le sue serie e i suoi recuperi, è in [Allenamenti di forza](../strength-workouts/). Qui non viene ripetuto.

## Aggiungere la schermata

Veloq non può aggiungere la schermata all'orologio né avviare un'attività lì. Può farlo solo l'orologio. Installa il campo da Garmin Connect. Un orologio tiene schermate dati per ogni attività, quindi aggiungi la schermata di Veloq una volta per ogni sport in cui la vuoi:

1. Sull'orologio, apri l'attività (Forza, Corsa o Bici) e le sue impostazioni.
2. Scegli Schermate dati, poi aggiungi una schermata.
3. Imposta uno dei suoi campi sul campo di Veloq.
4. Avvia l'attività e scorri fino a quella schermata. Dice Veloq, poi il tuo piano.

Fallo per Forza, poi Corsa, poi Bici. I nomi dei menu cambiano un po' da modello a modello, quindi controllali sul manuale del tuo orologio. Apri **{{label remoteLink.title}}**, poi **{{label garminWatch.title}}**, e uno sport risulta impostato appena la sua schermata ha salutato.

{{walk settings-linked-devices}}

## Cosa tiene l'orologio

L'orologio tiene le sedute e le gare aperte dei prossimi {{fact recording.watchPlanDays}} giorni, oggi compreso, fino a {{fact recording.watchPlanEntries}} voci. Le voci con una data vengono prima e quelle per un giorno qualsiasi per ultime. Note e tempo di assenza non ci vanno mai.

L'orologio tiene la propria data. Senza telefono vicino, le voci di domani diventano comunque quelle di oggi quando cambia il giorno, così l'elenco è giusto al mattino.

Il piano va all'orologio solo con **{{label garminWatch.watchPlan.switch}}** attivo. La pagina mostra cosa ha confermato l'orologio, e se una versione più recente aspetta. Spegni l'interruttore e l'orologio lascia andare ciò che teneva.

## Seguire una voce

Apri un'attività sull'orologio, poi il suo menu, e scegli **Plan**. L'elenco contiene le voci per lo sport di quell'attività, prima quelle di oggi. Scegline una e la schermata segue i suoi passi.

- Un passo a tempo scorre sul timer dell'attività, e un passo a distanza sulla distanza. Un passo senza nessuno dei due aspetta te.
- LAP passa al passo successivo. Su un passo che aspetta, LAP è il modo per chiuderlo.
- Metti in pausa l'attività e l'orologio del passo si ferma con lei. La schermata dice Paused.
- Il menu può saltare un passo, tornare indietro di uno o smettere di seguire.

Garmin registra l'attività. Veloq no.

## Quando l'attività torna

L'orologio scrive nell'attività la voce che hai seguito. Quando l'attività arriva a Veloq viene unita a quella voce, e la voce risulta fatta. Se la voce non si trova, o ne corrispondono due, non viene unito nulla e l'attività resta non abbinata. Dalla tu a una voce, come descrive [Allenamenti pianificati](../planned-workouts/).

## Scegliere le sezioni

**{{label garminWatch.sections.listTitle}}** nella pagina **{{label garminWatch.title}}** elenca le sezioni che l'orologio tiene, ciascuna con il suo miglior tempo. Una riga dice quando un miglior tempo più recente aspetta di andare all'orologio. Ogni riga ha **{{label garminWatch.sections.alwaysInclude}}** e **{{label garminWatch.sections.leaveOut}}**. Una sezione che includi sempre viene inviata per prima. Una sezione che escludi non viene mai inviata. Tocca di nuovo la scelta per restituire la sezione a Veloq. Le tue scelte restano in un back-up e si cancellano all'uscita dall'account.

## Impostazioni

Tre impostazioni stanno nella pagina **{{label garminWatch.title}}**, sotto **{{label garminWatch.settings.title}}**. L'orologio mostra **{{label garminWatch.settings.waiting}}** finché non conferma ciascuna.

- **{{label garminWatch.settings.show_sections}}** attiva o disattiva le sezioni nelle corse.
- **{{label garminWatch.settings.buzz_finish}}** fa vibrare l'orologio al traguardo.
- **{{label garminWatch.settings.buzz_rest}}** fa vibrare l'orologio quando finisce un riposo.

Altre due impostazioni stanno altrove.

- **{{label garminWatch.watchPlan.switch}}** sta nella pagina **{{label garminWatch.title}}**, e manda il piano all'orologio.
- **{{label planReminder.vibrateSwitch}}** sta nella pagina **{{label planReminder.pageTitle}}**. Fa vibrare l'orologio a ogni passo, e anche il telefono.

## Tenerlo aggiornato

**{{label garminWatch.watchPlan.updates}}.** Oggi funziona così: l'orologio sente il telefono quando un'attività è aperta. Veloq non promette che una schermata dell'orologio lasciata chiusa venga aggiornata.

<a id="on-an-iphone"></a>

## Su un iPhone

Il piano non va alla schermata di Veloq sull'orologio, che richiede un telefono Android. Con lo scambio attivo, intervals.icu può mandare gli allenamenti a un orologio che supporta. Si imposta su intervals.icu. La pagina **{{label planReminder.pageTitle}}** lo dice, e contiene l'interruttore dello scambio.

{{walk settings-plan-exchange}}
