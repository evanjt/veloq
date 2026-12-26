---
title: Pianificare l'allenamento
description: Pianifica questa settimana o qualsiasi altra, guarda indietro, abbina ciò che hai fatto a ciò che avevi pianificato e ricevi un promemoria ogni mattina. Nessun account intervals.icu richiesto.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Un piano in Veloq è tuo. Scrivilo sul telefono, cambialo quando la settimana prende una piega storta e metti ciò che hai fatto accanto a ciò che intendevi fare. Funziona tutto senza un account intervals.icu. Se ne hai uno, il piano può anche essere tenuto allineato, ma è una scelta che fai dopo e sta in fondo alla pagina.

## La tua prima settimana

Apri la scheda Fitness e vai alla pagina Calendar. La scheda **{{label weekPlan.title}}** è la settimana. Tocca **{{label weekPlan.add}}** su un giorno, diciamo martedì, e scrivi cosa pianifichi, per esempio "Corsa facile, 45 minuti". Basta questo. Sport, durata e il resto stanno sotto **{{label weekPlan.more}}** per quando ti servono.

{{walk fitness-plan}}

La schermata **{{label plan.title}}** è la stessa settimana a dimensione piena. Le due strade per arrivarci, le tre cifre in cima e cosa significa ogni riga sono su [la schermata Piano](../the-plan-screen/).

## Una settimana normale

La maggior parte delle settimane è l'ultima con qualche modifica. **{{label weekPlan.copy}}** porta dentro le righe di una settimana precedente, oppure ciò che hai davvero fatto in essa. Tieni premuta una voce per spostarla a domani, alla settimana prossima o a un giorno qualsiasi. Sotto **{{label weekPlan.more}}**, **{{label weekPlan.repeats}}** trasforma una corsa o una nuotata in una serie che si ripete ogni settimana o ogni due settimane.

Il tempo di assenza ha il suo tipo di voce, con un primo giorno e un ultimo giorno, oppure nessun ultimo giorno finché dura ancora. Una settimana può anche contenere una nota e obiettivi di tempo, distanza o carico. Un obiettivo è una cifra che hai scritto tu. Veloq non calcola nulla per esso e non riempie nulla.

## Tornare indietro e guardare avanti

Ogni settimana si apre, passata o futura, senza limite di anni. Spostati con **{{label weekPlan.previousWeek}}** e **{{label weekPlan.nextWeek}}**, oppure apri **{{label plan.weeks.switchWeeks}}** per vedere le settimane come elenco. Una settimana del mese scorso o di anni fa non costa più di questa da aprire.

In Settimane, **{{label plan.weeks.select}}** spunta le settimane da **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** o tenere come piano.

## Una gara e le settimane che portano lì

**{{label weekPlan.addRace}}** mette una gara su un giorno, con una lettera per quanto conta. Toccala per il suo foglio, che conta i giorni che mancano. **{{label plan.race.weeksBefore}}** apre Settimane con la gara in fondo, così la preparazione sta sopra.

## Allenamenti e piani salvati

**{{label planLibrary.title}}**, nel menu in cima alla schermata Piano, contiene gli allenamenti che riusi, come una serie in vasca o un giorno di gambe, e i piani. Un piano è una sequenza di settimane senza date. **{{label planLibrary.beginPlan}}** lo fa partire di lunedì, oppure lo fa finire su una gara già nel tuo piano, così una preparazione di otto settimane si chiude nella settimana della gara. Usare un piano aggiunge e basta. Non cambia mai una settimana che hai già scritto.

**{{label planLibrary.addFromFile}}** legge un file di allenamento FIT, ZWO, MRC o ERG e te lo mostra prima che venga scritto qualcosa.

## Mandare fuori il piano

**{{label plan.share.title}}**, nel menu in alto, scrive i giorni che scegli come file di calendario o come foglio di calcolo. Le voci senza giorno stanno solo nel foglio di calcolo.

## Abbinare ciò che hai fatto

Veloq non sceglie mai l'attività per una voce. Una voce riceve risposta da un'attività solo quando lo dici tu, o quando hai avviato la registrazione da quella voce. Niente viene abbinato in base al solo giorno o al solo sport.

Puoi dirlo in quattro posti:

- Da una voce: apri il suo giorno e scegli **{{label weekPlan.chooseActivity}}**.
- Da un'attività: il suo menu ha **{{label weekPlan.planRow}}**, dove la aggiungi a una voce, cambi la sua voce o ne fai partire una nuova da essa.
- Dopo una registrazione: il riepilogo ha una riga **{{label recording.plan.row}}**.
- Tante in una volta: **{{label weekPlan.assignTitle}}**, nel menu in cima alla schermata Piano, elenca le sedute e le gare passate a cui nulla risponde. Dove quel giorno è stata fatta un'attività dello stesso sport la riga la nomina, ma ogni casella parte vuota. Spunta ciò che è giusto e premi **{{label weekPlan.assignButton}}**. Il gruppo è una sola modifica con un solo Annulla.

Una voce passata a cui nulla risponde mostra un trattino sotto fatto. Non viene mai chiamata saltata.

## Il promemoria del mattino

Nella pagina **{{label planReminder.pageTitle}}** delle Settings, **{{label planReminder.switch}}** è spento finché non lo accendi. Una volta acceso, nomina le sedute e le gare pianificate per il giorno. Un giorno senza nulla di pianificato non riceve promemoria.

Il telefono tiene i promemoria dei prossimi 14 giorni. Se non apri Veloq per 14 giorni, si fermano finché non lo riapri. La pagina lo dice sotto l'interruttore. I promemoria sono un solo canale, **{{label planReminder.channelName}}**, quindi il suono e l'impostazione della schermata di blocco li cambi tu nelle impostazioni del telefono.

{{walk settings-plan-exchange}}

## Nella schermata Home

Il widget Piano mostra oggi e, nel widget medio, i due giorni successivi. Tocca una riga e Piano si apre su quel giorno. Come impostarlo è su [widget e scorciatoie](../../recording/widgets-and-shortcuts/).

## Con intervals.icu

Con un account intervals.icu, gli allenamenti del tuo calendario compaiono nella stessa settimana dei tuoi. Puoi spostarne o cambiarne uno solo in Veloq. Tenere le tue voci allineate con intervals.icu è un interruttore nella pagina **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, spento finché non lo accendi. Entrambe le cose sono su [la schermata Piano](../the-plan-screen/) e [scambiare i piani](../../sources/exchanging-plans/).

Senza un account il piano è esattamente lo stesso, solo che non ci sono allenamenti ricevuti da mostrare.
