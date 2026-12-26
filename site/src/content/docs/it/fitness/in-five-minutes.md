---
title: Fitness in cinque minuti
description: La scheda Fitness, le sue quattro pagine e l'unica idea che spiega di chi è il numero che stai guardando.
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

La scheda **{{label navigation.fitness}}** è dove vivono i numeri su _di te_, a differenza di quelli su una singola attività. Quanto sei in forma, quanto sei stanco, come si confrontano i tuoi migliori sforzi, quali sono le tue soglie.

{{walk tab-fitness}}

## Quattro pagine

Scorri di lato, oppure tocca il nome in alto.

- **{{label fitnessScreen.places.fitness}}** contiene il grafico {{label fitnessScreen.fitnessAndFatigue}} e le tendenze del benessere. [Fitness, fatica e forma](../fitness-fatigue-and-form/) spiega come leggerlo.
- **{{label fitnessScreen.places.calendar}}** è il tuo piano per la settimana, la scheda della settimana, e un anno di giorni colorati in base a quanto ti sei mosso. [La schermata Piano](../the-plan-screen/) spiega il piano.
- **{{label fitnessScreen.places.performance}}** è la tua curva di potenza o di passo. Se ne parla in [curve e migliori sforzi](../curves-and-best-efforts/).
- **{{label fitnessScreen.places.trends}}** è ciò che hai fatto: il tuo **{{label fitnessScreen.volume}}** nell'intervallo, le zone di allenamento e quest'anno contro l'anno scorso.

Senza intervals.icu e senza una fonte di benessere non c'è nessuna fitness da mostrare, quindi la scheda si apre su **{{label fitnessScreen.places.calendar}}**, che ha i tuoi totali.

Un solo selettore di intervallo (da una settimana a un anno) imposta il periodo per Fitness, Performance e Trends insieme. Nella pagina Fitness il selettore sta sopra una striscia dei giorni dell'anno, un blocco per ciascuno, sfumato in base a quanto ti sei mosso, con l'intervallo scelto colorato dietro. Premi o trascina sulla striscia per scegliere un giorno: i grafici di fitness e benessere leggono quel giorno e **{{label fitnessScreen.clearDay}}** li rimette a posto. La pagina Calendar ha fissati lo stesso selettore e la stessa striscia, quindi un giorno scelto in una delle due pagine è quello che mostrano entrambe. La sua scheda della settimana ha un selettore proprio di settimana, mese e periodi più lunghi. Performance ha una riga di tre icone di sport (ciclismo, corsa e nuoto) e nomina quello che scegli. Finché non ne scegli uno, Veloq prende quello dei tre che hai fatto di più di recente, oppure puoi impostare **{{label settings.primarySport}}** nelle Impostazioni. Trends ha un'icona per ogni tipo di sport che hai fatto. Toccane quante vuoi, o nessuna per contarli tutti. Scegliere lì ciclismo, corsa o nuoto sposta Performance sulla stessa curva. Uno sport senza curva, come una seduta in palestra, lascia Performance dov'era.

La scheda **{{label fitnessScreen.volume}}** disegna una barra al giorno per una settimana o un mese, e una barra a settimana, da lunedì a domenica, per qualsiasi periodo più lungo. Ogni barra è impilata per sport, nel colore di quello sport, così una settimana mista di bici e corsa le mostra entrambe. Scegli uno sport nella riga sopra e restano solo le sue barre, con la scala ridisegnata. Le due cifre sopra le barre sono la media al giorno o alla settimana e il totale dell'intervallo. La media conta solo le barre concluse, quindi quella ancora in corso è disegnata in contorno e lasciata fuori. Tocca o trascina su una barra per mettere le sue date e le sue cifre negli stessi due punti. **{{label stats.hours}}**, **{{label activity.distance}}** o **{{label metrics.load}}** è una scelta unica per la pagina, e il confronto tra anni la segue. La forza non ha distanza, quindi quell'abbinamento ottiene un grafico vuoto che lo dice.

## Il tuo piano della settimana

La pagina **{{label fitnessScreen.places.calendar}}** contiene la scheda **{{label weekPlan.title}}**, sotto la scheda della settimana finché non le riordini. È il piano che scrivi per la settimana, in otto righe: da lunedì a domenica, poi **{{label weekPlan.anyDay}}**. Ogni riga è alta una riga, vuota o piena, così la scheda non cambia mai altezza quando arrivano i dati. Contiene il piano e nient'altro. Quello che hai fatto sta nella scheda della settimana qui sotto e nella pagina Fitness. Pianificare in anticipo, tornare indietro e assegnare quello che hai fatto sono spiegati in [pianificare il tuo allenamento](../planning/).

{{walk fitness-calendar}}

- Tocca una riga con una voce per aprire il suo giorno.
- Tocca una riga vuota per aggiungere una voce a quel giorno.
- Usa le frecce in alto per passare a un'altra settimana.
- **{{label plan.open}}**, in fondo, apre la [schermata Piano](../the-plan-screen/) sulla settimana che la scheda mostra, con quello che hai pianificato accanto a quello che hai fatto.

Il piano è conservato sul telefono e nel suo backup. Funziona senza un account intervals.icu, e una libreria Veloq con soli file, Garmin o una fonte di salute ne ha uno allo stesso modo.

Tira verso il basso per chiedere una sincronizzazione.

## L'idea di fondo: di chi è il numero

Carico, fitness, fatica e forma sono di intervals.icu. Veloq li mostra come li serve intervals.icu e non ne calcola nessuno da sé:

- **Solo intervals.icu.** Ogni cifra è di intervals.icu.
- **intervals.icu più altre fonti** (file, Garmin, le registrazioni del telefono stesso). Fitness, fatica e forma sono i giorni di intervals.icu. Un'attività che intervals.icu non ha non porta carico e non aggiunge nulla.
- **Senza intervals.icu.** Non ci sono carico, fitness, fatica né forma. Restano i totali, il calendario, le curve, i migliori sforzi e il benessere.

[Di chi è il numero](../whose-number-it-is/) dà i dettagli e la breve lista di ciò che non ottieni senza intervals.icu.

## Due cose da fare per prime

1. Apri il pulsante **{{label fitnessScreen.understandingMetrics}}** sul grafico. Dice cosa sono le cifre e da dove vengono.
2. Controlla le tue soglie. Arrivano dalle tue fonti, e le tue zone e il tempo passato in ciascuna le seguono. [Soglie e profilo](../thresholds-and-profile/) dice da dove arriva ognuna.

## I dettagli

Quando vuoi il metodo dietro un numero, le [pagine avanzate](../#the-detail) danno l'aritmetica.
