---
title: Leggere forma fisica, fatica e freschezza
description: Cosa significano le tre linee del grafico Forma, come leggere le zone di freschezza e cosa aggiungono il calendario e la scheda settimana.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

Il grafico {{label fitnessScreen.fitnessAndFatigue}} è la prima cosa nella pagina {{label fitnessScreen.places.fitness}}, e quella per cui la maggior parte delle persone apre Veloq.

{{walk tab-fitness}}

## I tre numeri

- **Fitness** è il tuo carico di allenamento mediato su un periodo lungo, {{fact fitness.defaultDays.fitness}} giorni salvo diversa indicazione di intervals.icu. Sale piano e scende piano. È ciò che hai costruito.
- **Fatica** è lo stesso carico mediato su un periodo breve, {{fact fitness.defaultDays.fatigue}} giorni. Schizza in alto dopo una settimana dura e scende dopo un riposo. È ciò che ti stai portando addosso.
- **Forma** è fitness meno fatica. Positiva vuol dire che porti meno di quanto hai costruito. Negativa vuol dire che ci stai attingendo.

Tutti e tre sono di intervals.icu, calcolati lì dai carichi che possiede. Veloq li mostra così come sono e non aggiunge nulla, quindi un'attività che intervals.icu non ha non ne muove nessuno. Una libreria senza intervals.icu non ha il grafico della fitness.

## Le zone

Il grafico della forma sotto le linee è colorato a zone:

- **{{label formZones.highRisk}}**, molto negativa: tanta fatica per la fitness che c'è dietro.
- **{{label formZones.optimal}}**: l'intervallo in cui di solito si fa l'allenamento duro.
- **{{label formZones.greyZone}}**, intorno allo zero: né stanco né fresco.
- **{{label formZones.fresh}}**: riposato, pronto a gareggiare.
- **{{label formZones.transition}}**: così riposato che probabilmente hai perso fitness.

I limiti esatti e i calcoli sono in [fitness, fatica e forma](../advanced/fitness-fatigue-and-form/). Sono indicazioni, non regole. Un sacco di gente sta benissimo al bordo di una zona e malissimo in mezzo a un'altra.

**{{label settings.formDisplay}}** nelle impostazioni {{label settings.display}} sceglie se la forma si legge come numero o come percentuale della fitness. **{{label settings.formDisplayAuto}}** segue il tuo profilo intervals.icu, e si legge come numero se non ne hai uno.

## Leggere un giorno

Trascina lungo il grafico per leggere qualsiasi giorno. La piccola griglia sotto il periodo è il tuo ultimo anno, un quadrato al giorno, e i quadrati colorati sono il periodo che hai scelto. Premi o trascina su di essa e la data del giorno, le attività e il tempo in movimento prendono il posto del periodo. Tocca quella riga e il giorno si apre. Se quel giorno hai fatto più di una cosa, scegli quale. La croce riporta il periodo.

**{{label fitnessScreen.rampRate}}** è quanto è cambiata la tua fitness nell'ultima settimana, come la fornisce intervals.icu. Una salita ripida è il modo in cui ci si fa male, quindi tienila d'occhio dopo un blocco di settimane dure.

Tocca **{{label fitnessScreen.understandingMetrics}}** per i giorni in uso e da dove arrivano le cifre. [Di chi è il numero](../whose-number-it-is/) spiega perché conta.

## La pagina calendario

**{{label fitnessScreen.places.calendar}}** ti dà una vista diversa delle stesse settimane:

- La **scheda settimana** confronta questa settimana, mese o periodo più lungo con lo stesso periodo precedente: attività, tempo, distanza e carico. Non mostra nessuna freccia se entrambi i periodi non sono interamente sul tuo telefono.
- Il **calendario delle attività** è fino a un anno di giorni, colorati in base al tempo totale in movimento. Tocca e trascina per leggere fitness, fatica, forma, sonno e peso di un giorno.
- Il **confronto tra anni** mette questo anno accanto al precedente, mese per mese.

Se un messaggio dice che parte dell'intervallo non è ancora scaricata, toccalo e il foglio della cronologia ti lascia scaricare il resto.
