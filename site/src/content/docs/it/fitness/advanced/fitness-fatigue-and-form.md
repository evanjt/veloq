---
title: Fitness, fatica e forma
description: Da dove arrivano fitness, fatica, forma e ramp rate, cosa ci aggiunge una singola attività e come si legge la forma.
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Fitness, fatica e forma sono di intervals.icu. Li calcola dal carico di ogni giorno che possiede, e Veloq mostra ogni giorno come lo ha servito intervals.icu. Veloq non ne calcola nessuno sul telefono, quindi un'attività che intervals.icu non ha non aggiunge nulla, e una libreria senza intervals.icu non ha né fitness, né fatica, né forma.

## Due medie mobili

Sia la fitness sia la fatica sono una media del carico giornaliero che dà ai giorni recenti più peso di quelli vecchi. Ogni giorno la media si sposta verso il carico di quel giorno di una parte della distanza:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

La fitness usa una lunga serie di giorni, quindi si muove piano. La fatica ne usa una breve, quindi si muove in fretta. I giorni sono quelli che intervals.icu tiene per ogni data, e {{label thresholds.title}} li mostra. Se non ce ne sono, valgono i predefiniti: {{fact fitness.defaultDays.fitness}} giorni per la fitness e {{fact fitness.defaultDays.fatigue}} per la fatica. I giorni non si impostano in Veloq.

La pagina di un'attività mostra cosa ha aggiunto quella singola attività: il suo carico per il peso qui sopra, per la fitness e per la fatica nella sua data. Una sessione di forza aggiunge alla fatica e niente alla fitness. Un'attività senza carico da intervals.icu non mostra nessuna quota.

La **ramp rate** è quanto è cambiata la fitness nell'ultima settimana, come la dà intervals.icu per quel giorno.

{{walk fitness-chart}}

## Forma

La forma è fitness meno fatica, ciascuna arrotondata prima, così i tre numeri di un giorno tornano sempre. In percentuale, è quella differenza come quota della fitness arrotondata. Un giorno la cui fitness si arrotonda a zero non ha percentuale.

| Forma                                                          | Zona                           |
| -------------------------------------------------------------- | ------------------------------ |
| Sotto {{fact form.edges.highRisk}}                             | {{label formZones.highRisk}}   |
| Da {{fact form.edges.highRisk}} a {{fact form.edges.optimal}} | {{label formZones.optimal}}    |
| Da {{fact form.edges.optimal}} a {{fact form.edges.greyZone}} | {{label formZones.greyZone}}   |
| Da {{fact form.edges.greyZone}} a {{fact form.edges.fresh}}   | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} e oltre                              | {{label formZones.transition}} |

Gli stessi limiti valgono sia che la forma si legga come numero sia come percentuale. La scelta **{{label settings.formDisplay}}** nelle impostazioni {{label settings.display}} decide quale: **{{label settings.formDisplayAuto}}** segue il tuo profilo intervals.icu, e si legge come numero quando non ce n'è uno.

## Di chi sono i carichi

I carichi dietro ogni giorno sono di intervals.icu. Un'attività che non possiede (un file, un'attività Garmin, una registrazione dal telefono) non ha carico, e il grafico è lo stesso con o senza. [Di chi è il numero](../../whose-number-it-is/) spiega cosa mostra comunque una libreria senza intervals.icu.

Quando due fonti riportano lo stesso giorno, [Quale cifra vince](../../../sources/advanced/which-figure-wins/) dice quale mostra il giorno.
