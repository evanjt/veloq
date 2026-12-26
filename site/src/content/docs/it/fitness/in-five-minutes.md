---
title: Fitness in cinque minuti
description: La scheda Fitness, le sue quattro pagine e l'unica idea che spiega di chi è il numero che stai guardando.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

La scheda **{{label navigation.fitness}}** è dove vivono i numeri su *di te*, a differenza di quelli su una singola attività. Quanto sei in forma, quanto sei stanco, come si confrontano i tuoi migliori sforzi, quali sono le tue soglie.

{{walk tab-fitness}}

## Quattro pagine

Scorri di lato, oppure tocca il nome in alto.

- **{{label fitnessScreen.places.fitness}}** contiene il grafico {{label fitnessScreen.fitnessAndFatigue}} e le tendenze del benessere. [Fitness, fatica e forma](../fitness-fatigue-and-form/) spiega come leggerlo.
- **{{label fitnessScreen.places.calendar}}** è la scheda della settimana, un anno di giorni colorati in base a quanto ti sei mosso e quest'anno contro l'anno scorso.
- **{{label fitnessScreen.places.performance}}** è la tua curva di potenza o di passo. Se ne parla in [curve e migliori sforzi](../curves-and-best-efforts/).
- **{{label fitnessScreen.places.trends}}** sono le zone di allenamento, l'FTP stimata, la soglia e il disaccoppiamento aerobico.

Un solo selettore di intervallo (da una settimana a un anno) imposta il periodo per Fitness, Performance e Trends insieme. Nella pagina Fitness il selettore sta sopra una striscia dei giorni dell'anno, un blocco per ciascuno, sfumato in base a quanto ti sei mosso, con l'intervallo scelto colorato dietro. Premi o trascina sulla striscia per scegliere un giorno: i grafici di fitness e benessere leggono quel giorno e **{{label fitnessScreen.clearDay}}** li rimette a posto. La pagina Calendar non ce l'ha e la sua scheda della settimana ha un proprio selettore di settimana, mese e periodi più lunghi. I chip degli sport (ciclismo, corsa, nuoto) compaiono in Performance e Trends. Finché non ne scegli uno, Veloq prende quello dei tre che hai fatto di più di recente, oppure puoi impostare **{{label settings.primarySport}}** nelle Impostazioni.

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
